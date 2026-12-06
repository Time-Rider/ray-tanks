import { findSpawn, isFree, randomBetween, type Arena, type Random } from "../arena.ts";
import { angleDifference, headingTo, turnToward } from "../bots/controls.ts";
import { nearPath } from "../bots/perception.ts";
import type { GameConfig } from "../config.ts";
import type { Tank } from "../game.ts";
import { add, distance, fromAngle, scale, type Vector } from "../geometry.ts";
import type { Modifier } from "./types.ts";

/** Phantom tanks get ids from here up, so they never share one with a real tank. */
export const PHANTOM_ID_BASE = 1000;
/** Phantoms wander to spots this many tank radii from the tank that sees them. */
export const WANDER_RANGE = [6, 16] as const;
/** Seconds a phantom waits, facing the tank that sees it, after reaching a spot. */
const WAIT_SECONDS = [0.6, 2] as const;
/** Distance at which a phantom has reached a waypoint. */
const WAYPOINT_REACHED = 8;
/**
 * A real tank (other than its viewer) this many tank radii from a phantom makes it drive away, as a real tank
 * would avoid running into another: other tanks do not see the phantom, so they would drive right into it.
 */
export const AVOID_RADII = 6;
/** Seconds between a phantom's tries to find a way out when cornered. */
const REPLAN_SECONDS = 0.3;
/** A phantom drives away from its viewer only when it comes this many tank radii close. */
export const VIEWER_AVOID_RADII = 3;
/** Spots a phantom drives away to keep at least this many tank radii from real tanks. */
const CLEAR_RADII = 8;

/** A tank seen by one tank only, in its mind: it looks and moves like a real one but is not there. */
export interface Phantom {
  /** What the viewer sees: a tank with a copied name and color. */
  tank: Tank;
  /** The tank whose mind it is in. */
  viewerId: number;
  route: Vector[];
  waitUntil: number;
  /** Whether it is driving away from a tank that came close. */
  evading?: boolean;
  /** Game time before which it does not look for a way out again (finding routes takes time). */
  replanAt?: number;
}

/** A phantom that has just vanished, and why. */
export interface Pop {
  phantom: Phantom;
  cause: "shot" | "touch" | "ended";
}

/** Finds a route for a tank between two points, or null. */
export type Router = (from: Vector, to: Vector) => Vector[] | null;

/**
 * The phantoms of every tank holding a Mirage: a few tanks each that only it sees, as extra enemies. They copy a
 * real opponent's name and color, appear like a respawning tank, drive about near their viewer along real routes,
 * and face it while they wait; they never fire, block, or score. A phantom vanishes when a beam or an explosion
 * touches it, when a real tank runs into it, or when its viewer's Mirage ends.
 */
export class MirageField {
  private readonly arena: Arena;
  private readonly config: GameConfig;
  private readonly random: Random;
  private readonly route: Router;
  /** Each viewer's Mirage and its phantoms (those not popped yet). */
  private readonly minds = new Map<number, { modifier: Modifier; phantoms: Phantom[] }>();
  private nextId = PHANTOM_ID_BASE;

  constructor(arena: Arena, config: GameConfig, random: Random, route: Router) {
    this.arena = arena;
    this.config = config;
    this.random = random;
    this.route = route;
  }

  /** Every phantom, of every viewer. */
  all(): Phantom[] {
    return [...this.minds.values()].flatMap((mind) => mind.phantoms);
  }

  /** The phantom tanks tank `viewerId` sees. */
  seenBy(viewerId: number): Tank[] {
    return this.minds.get(viewerId)?.phantoms.map((phantom) => phantom.tank) ?? [];
  }

  /**
   * Advances to game time `time`: gives new Mirages their phantoms and removes those of Mirages that ended, moves
   * the phantoms, and pops those a real tank runs into. Returns the phantoms that vanished.
   */
  update(time: number, dt: number, tanks: readonly Tank[]): Pop[] {
    const pops: Pop[] = [];

    for (const [viewerId, mind] of this.minds) {
      const viewer = tanks.find((tank) => tank.id === viewerId);

      if (viewer?.modifier !== mind.modifier) {
        pops.push(...mind.phantoms.map((phantom) => ({ phantom, cause: "ended" as const })));
        this.minds.delete(viewerId);
      }
    }

    for (const viewer of tanks) {
      const count = viewer.modifier?.crate.mirage?.phantoms ?? 0;

      if (count > 0 && viewer.modifier && !this.minds.has(viewer.id)) {
        this.minds.set(viewer.id, { modifier: viewer.modifier, phantoms: this.conjure(viewer, count, tanks, time) });
      }
    }

    const reach = this.config.tank.radius * 2;

    for (const [viewerId, mind] of this.minds) {
      const viewer = tanks.find((tank) => tank.id === viewerId);

      const others = tanks.filter((tank) => tank.alive && tank.id !== viewerId).map((tank) => tank.position);

      for (const phantom of mind.phantoms) {
        this.move(phantom, viewer, others, time, dt);
      }

      const touched = mind.phantoms.filter((phantom) =>
        tanks.some((tank) => tank.alive && distance(tank.position, phantom.tank.position) < reach));
      pops.push(...this.remove(viewerId, touched, "touch"));
    }

    return pops;
  }

  /** Pops the phantoms a beam's path (`points`) or an explosion (`position`, `radius`) touches. */
  popBy(beams: readonly (readonly Vector[])[], blasts: readonly { position: Vector; radius: number }[]): Pop[] {
    const radius = this.config.tank.radius;
    const pops: Pop[] = [];

    for (const [viewerId, mind] of this.minds) {
      const hit = mind.phantoms.filter(({ tank }) =>
        beams.some((points) => nearPath(tank.position, points, radius)) ||
        blasts.some((blast) => distance(blast.position, tank.position) <= blast.radius + radius));
      pops.push(...this.remove(viewerId, hit, "shot"));
    }

    return pops;
  }

  private remove(viewerId: number, phantoms: readonly Phantom[], cause: Pop["cause"]): Pop[] {
    const mind = this.minds.get(viewerId);

    if (!mind || !phantoms.length) {
      return [];
    }

    // The Mirage stays, with fewer phantoms: popped ones do not come back.
    mind.phantoms = mind.phantoms.filter((phantom) => !phantoms.includes(phantom));
    return phantoms.map((phantom) => ({ phantom, cause }));
  }

  /** New phantoms for `viewer`, each copying a different living opponent where there are enough. */
  private conjure(viewer: Tank, count: number, tanks: readonly Tank[], time: number): Phantom[] {
    // Living opponents, in a random order (a destroyed one's double would give itself away).
    const living = tanks.filter((tank) => tank !== viewer && tank.alive);
    const models = (living.length ? living : tanks.filter((tank) => tank !== viewer))
      .map((tank) => ({ tank, order: this.random() }))
      .sort((a, b) => a.order - b.order)
      .map(({ tank }) => tank);
    const phantoms: Phantom[] = [];
    const radius = this.config.tank.radius;

    for (let index = 0; index < count && models.length; index++) {
      const model = models[index % models.length];
      // Placed like a respawning tank: away from every tank, real or phantom.
      const occupied = [...tanks.filter((tank) => tank.alive).map((tank) => tank.position),
        ...phantoms.map((phantom) => phantom.tank.position)];
      const position = findSpawn(this.arena, radius, occupied, this.random, this.config.arena.placementAttempts);

      if (!position) {
        break;
      }

      phantoms.push({
        viewerId: viewer.id,
        route: [],
        waitUntil: time + randomBetween(this.random, ...WAIT_SECONDS),
        tank: {
          id: this.nextId++,
          name: model.name,
          color: model.color,
          position,
          angle: randomBetween(this.random, 0, Math.PI * 2),
          score: 0,
          alive: true,
          respawnIn: 0,
          protection: this.config.tank.spawnProtectionSeconds,
          cooldown: 0,
          reloadSeconds: this.config.laser.cooldownSeconds,
          spawnedAt: time,
          modifier: null,
          seen: 1,
          exposedUntil: -Infinity
        }
      });
    }

    return phantoms;
  }

  /**
   * Drives a phantom like a bot on patrol: to a spot near its viewer, then a pause facing the viewer. It drives
   * away from real tanks (`others`) that come close.
   */
  private move(phantom: Phantom, viewer: Tank | undefined, others: readonly Vector[], time: number, dt: number): void {
    const { tank } = phantom;
    const { speed, turnSpeed, radius } = this.config.tank;
    tank.protection = Math.max(0, tank.protection - dt);
    tank.cooldown = 0;
    // It keeps clear of its viewer too, though closer, since it prowls around it.
    const crowded = others.some((other) => distance(other, tank.position) < radius * AVOID_RADII) ||
      (viewer !== undefined && distance(viewer.position, tank.position) < radius * VIEWER_AVOID_RADII);

    // It picks a way out when a tank comes close, and again if it has got nowhere yet.
    if (crowded && (!phantom.evading || !phantom.route.length) && viewer && time >= (phantom.replanAt ?? 0)) {
      phantom.route = this.wander(tank.position, viewer.position, others) ?? phantom.route;
      phantom.evading = true;
      phantom.replanAt = time + REPLAN_SECONDS;
    } else if (!crowded) {
      phantom.evading = false;
    }

    while (phantom.route.length && distance(tank.position, phantom.route[0]) < WAYPOINT_REACHED) {
      phantom.route.shift();

      if (!phantom.route.length) {
        phantom.waitUntil = time + randomBetween(this.random, ...WAIT_SECONDS);
      }
    }

    const waypoint = phantom.route[0];

    if (!waypoint) {
      if (viewer) {
        tank.angle += turnToward(tank.angle, headingTo(tank.position, viewer.position), turnSpeed, dt) * turnSpeed * dt;
      }

      if (time >= phantom.waitUntil && viewer) {
        phantom.route = this.wander(tank.position, viewer.position, others) ?? [];
        phantom.waitUntil = time + WAIT_SECONDS[0];
      }

      return;
    }

    const heading = headingTo(tank.position, waypoint);
    tank.angle += turnToward(tank.angle, heading, turnSpeed, dt) * turnSpeed * dt;

    if (Math.abs(angleDifference(tank.angle, heading)) < 0.6) {
      const step = Math.min(speed * dt, distance(tank.position, waypoint));
      const next = add(tank.position, scale(fromAngle(tank.angle), step));

      // Routes keep clear of walls; if turning cut a corner into one, the phantom waits for its next route.
      if (isFree(this.arena, next, radius)) {
        tank.position = next;
        tank.tread = (tank.tread ?? 0) + step;
      } else {
        phantom.route = [];
      }
    }
  }

  /** A route to a random free spot near `center`, clear of the tanks at `avoid`, or null if none is found. */
  private wander(from: Vector, center: Vector, avoid: readonly Vector[]): Vector[] | null {
    const radius = this.config.tank.radius;

    for (let attempt = 0; attempt < 12; attempt++) {
      const spot = add(center, scale(fromAngle(randomBetween(this.random, 0, Math.PI * 2)),
        radius * randomBetween(this.random, ...WANDER_RANGE)));

      if (isFree(this.arena, spot, radius) && avoid.every((other) => distance(other, spot) >= radius * CLEAR_RADII)) {
        const route = this.route(from, spot);

        if (route?.length) {
          return route;
        }
      }
    }

    return null;
  }
}
