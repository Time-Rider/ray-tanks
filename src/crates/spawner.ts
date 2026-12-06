import { isFree } from "../arena-collision.ts";
import { randomBetween, type Arena, type Random } from "../arena.ts";
import type { GameConfig } from "../config.ts";
import { distance, type Vector } from "../geometry.ts";
import { crateModules } from "./modules.ts";
import type { Crate, CrateModule } from "./types.ts";

/** A crate's size: the radius of the circle it fits in, as a share of a tank's radius. */
export const CRATE_SIZE = 0.75;
/** New crates keep at least this many tank radii from living tanks, so none appears under or next to a tank. */
export const TANK_GAP = 6;
/** New crates keep at least this many tank radii from other crates. */
export const CRATE_GAP = 6;
/** Seconds before trying again when there is no room for a crate. */
export const RETRY_SECONDS = 1;

/** What the spawner needs to know about a tank. */
export interface CrateCollector {
  id: number;
  position: Vector;
  alive: boolean;
}

/** A crate a tank drove over this step. */
export interface Pickup {
  tankId: number;
  crate: Crate;
}

/** The radius of a crate for tanks of `tankRadius`. */
export function crateRadius(tankRadius: number): number {
  return tankRadius * CRATE_SIZE;
}

/**
 * What a new crate holds: a good modifier with a chance of `luck` percent, otherwise a bad one, each kind of its
 * effect equally likely. If there are no crates of the chosen effect, one of the other is used; with no crates at
 * all, null.
 */
export function chooseContents(modules: readonly CrateModule[], luck: number, random: Random): CrateModule | null {
  if (!modules.length) {
    return null;
  }

  const good = modules.filter((module) => module.effect === "good");
  const bad = modules.filter((module) => module.effect === "bad");
  const wanted = random() * 100 < luck ? good : bad;
  const pool = wanted.length ? wanted : good.length ? good : bad;
  return pool[Math.floor(random() * pool.length)];
}

/**
 * Drops crates in the arena as the settings say and hands them to the tanks that drive over them. A new crate comes
 * after a random wait within the spawn interval, at a random free spot a tank can reach, away from tanks and other
 * crates. The wait only runs while there are fewer crates than the most allowed. A crate disappears when its
 * lifetime is up.
 */
export class CrateSpawner {
  crates: Crate[] = [];
  private readonly settings: GameConfig["crates"];
  private readonly arena: Arena;
  private readonly tankRadius: number;
  private readonly random: Random;
  private readonly attempts: number;
  private readonly modules: () => readonly CrateModule[];
  private spawnIn: number;
  private nextId = 0;

  constructor(
    config: GameConfig, arena: Arena, random: Random, modules: () => readonly CrateModule[] = crateModules
  ) {
    this.settings = config.crates;
    this.arena = arena;
    this.tankRadius = config.tank.radius;
    this.random = random;
    this.attempts = config.arena.placementAttempts;
    this.modules = modules;
    this.spawnIn = this.interval();
  }

  /**
   * Advances to game time `time`, `dt` seconds after the last update: removes expired crates, hands crates to the
   * living tanks touching them (each tank takes at most one per step, the nearest), and drops a new crate when one
   * is due. Returns the pickups.
   */
  update(time: number, dt: number, tanks: readonly CrateCollector[]): Pickup[] {
    this.crates = this.crates.filter((crate) => crate.expiresAt > time);
    const pickups: Pickup[] = [];
    const reach = this.tankRadius + crateRadius(this.tankRadius);

    for (const tank of tanks) {
      if (!tank.alive) {
        continue;
      }

      let nearest: Crate | null = null;

      for (const crate of this.crates) {
        const gap = distance(tank.position, crate.position);

        if (gap <= reach && (!nearest || gap < distance(tank.position, nearest.position))) {
          nearest = crate;
        }
      }

      if (nearest) {
        this.crates = this.crates.filter((crate) => crate !== nearest);
        pickups.push({ tankId: tank.id, crate: nearest });
      }
    }

    if (this.crates.length < this.settings.maxCount) {
      this.spawnIn -= dt;

      if (this.spawnIn <= 0) {
        this.spawnIn = this.spawn(time, tanks) ? this.interval() : RETRY_SECONDS;
      }
    }

    return pickups;
  }

  /** Drops a crate now, if there is room and any kind of crate to drop. */
  spawn(time: number, tanks: readonly CrateCollector[]): Crate | null {
    const contents = chooseContents(this.modules(), this.settings.luck, this.random);
    const position = contents ? this.findSpot(tanks) : null;

    if (!contents || !position) {
      return null;
    }

    const crate = { id: this.nextId++, position, contents, spawnedAt: time, expiresAt: time + this.settings.lifetimeSeconds };
    this.crates.push(crate);
    return crate;
  }

  private interval(): number {
    return randomBetween(this.random, this.settings.spawnMinSeconds, this.settings.spawnMaxSeconds);
  }

  /** A random spot where a tank fits (so tanks can reach it), away from living tanks and other crates. */
  private findSpot(tanks: readonly CrateCollector[]): Vector | null {
    const radius = this.tankRadius;

    for (let attempt = 0; attempt < this.attempts; attempt++) {
      const point = {
        x: randomBetween(this.random, 0, this.arena.width),
        y: randomBetween(this.random, 0, this.arena.height)
      };

      if (isFree(this.arena, point, radius) &&
        tanks.every((tank) => !tank.alive || distance(point, tank.position) >= radius * TANK_GAP) &&
        this.crates.every((crate) => distance(point, crate.position) >= radius * CRATE_GAP)) {
        return point;
      }
    }

    return null;
  }
}
