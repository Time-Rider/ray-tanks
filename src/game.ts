import { validateConfig, type GameConfig } from "./config.ts";
import { createArena, findSpawn, isFree, randomBetween, type Arena, type Random } from "./arena.ts";
import {
  add, distance, dot, fromAngle, length, normalize, scale, subtract, type Segment, type Vector
} from "./geometry.ts";
import { standardFiring, volleyVictims, type Hit } from "./shot.ts";
import { MatchClock } from "./match-clock.ts";
import { AdaptiveDifficulty } from "./bots/adaptive.ts";
import { BotAgent, type BotWorld } from "./bots/agent.ts";
import { MAX_LEVEL, MIN_LEVEL } from "./bots/level.ts";
import { brainModule } from "./bots/modules.ts";
import { FULL_VISION, nearPath, type ShotEvent, type VisionRules } from "./bots/perception.ts";
import { BotServices } from "./bots/services/index.ts";
import type { BotProfile, BrainState } from "./bots/types.ts";
import { BotAwareness } from "./game-modes/bot-awareness.ts";
import type { Perception } from "./game-modes/perception.ts";
import { steer, type Stick } from "./steering.ts";
import { cloakVisibility, modifierFrom, spendShot, survivingDeath, tickModifier } from "./crates/modifiers.ts";
import { crateModules } from "./crates/modules.ts";
import { CrateSpawner, type Pickup } from "./crates/spawner.ts";
import { MirageField, type Phantom, type Pop } from "./crates/phantoms.ts";
import type { Crate, CrateModule, Modifier } from "./crates/types.ts";

export interface Tank {
  id: number;
  name: string;
  color: string;
  position: Vector;
  angle: number;
  score: number;
  alive: boolean;
  respawnIn: number;
  protection: number;
  cooldown: number;
  /** How far the tank has driven, forward less backward: rolls its tracks' treads. */
  tread?: number;
  /** How long the current reload takes in all (crates can change it), for showing its progress. */
  reloadSeconds: number;
  spawnedAt: number;
  /** The modifier from the last crate the tank picked up, until it runs out: a tank holds one at a time. */
  modifier: Modifier | null;
  /** How visible the tank is to others, from 0 to 1: less than 1 only while it is cloaked. */
  seen: number;
  /** Game time until which a cloaked tank stays visible after giving itself away. */
  exposedUntil: number;
}

export interface Beam {
  points: Vector[];
  color: string;
  life: number;
  duration: number;
  /** Half the beam's width; none (0) for the normal, thin beam. */
  radius?: number;
  /** A feeble beam (Microbeam): drawn thinner, flickering. */
  thin?: boolean;
}

/**
 * An explosion (or a shield flaring as it saves its tank, or a phantom fizzling out) being shown, fading out over
 * `duration` seconds.
 */
export interface Explosion {
  /**
   * "fire" by default; "skew" marks a bounce that went off its proper angle; "guard" shows the mirror or shield
   * (`guard`) of the tank `followId` that turned a beam aside.
   */
  kind?: "fire" | "shield" | "fizzle" | "skew" | "guard";
  guard?: CrateModule;
  /** A tank the effect stays on as it moves. */
  followId?: number;
  /** For "skew": the direction the beam should have bounced in, and the one it took. */
  ideal?: Vector;
  actual?: Vector;
  /** Only this tank sees it (a phantom's end is in its viewer's mind); everyone by default. */
  viewerId?: number;
  position: Vector;
  radius: number;
  color: string;
  life: number;
  duration: number;
}

/** Seconds an explosion stays on screen, at least (and no shorter than a beam). */
export const EXPLOSION_SECONDS = 0.5;
/** Seconds a shield flares when it saves its tank. */
export const SHIELD_FLASH_SECONDS = 0.6;
/** Seconds a phantom takes to fizzle out. */
export const FIZZLE_SECONDS = 0.5;
/**
 * A tank scraping along a wall keeps this power of the sine of its angle (from pushing squarely) of the sideways
 * part of its motion: nearly all of it at a glancing angle, little when pushing almost squarely, none square on.
 */
export const SCRAPE_EXPONENT = 2;
/** Radians per second a tank pushing into a wall at 45° swings round to line up with it (less at other angles). */
export const ALIGN_SPEED = 1;
/** Seconds a skewed bounce's spark and ghost path show. */
export const SKEW_SECONDS = 0.7;

export interface Controls {
  forward: boolean;
  backward: boolean;
  left: boolean;
  right: boolean;
  fire: boolean;
  /** A touch stick steering the tank; while it is held, it takes the place of the four direction keys. */
  stick?: Stick | null;
}

/** A fired laser, reported to listeners even if its beams expire before the next frame is drawn. */
export interface Shot {
  shooterId: number;
  /** The path of each beam fired: usually one, more with some crates. */
  beams: readonly (readonly Vector[])[];
  /** The tanks the shot destroyed, by beams or explosions, each once. */
  hitIds: readonly number[];
  /** The same, each with the tank credited: the shooter, or a mirror that turned the beam. */
  hits: readonly Hit[];
  /** Tanks a shield saved from the shot. */
  shieldedIds: readonly number[];
  time: number;
}

export type ShotListener = (shot: Shot) => void;

const COLORS = [
  "#55f5e1",
  "#ffba61",
  "#f06d92",
  "#a893ff",
  "#83d989",
  "#72b7ff"
];
const NAMES = [
  "YOU",
  "NOVA",
  "VEX",
  "ORBIT",
  "PIXEL",
  "ECHO",
  "COMET",
  "FLUX",
  "ION",
  "RIFT",
  "ZERO",
  "MICA",
  "BOLT"
];

function closestPoint(point: Vector, { a, b }: Segment): Vector {
  const side = subtract(b, a);
  const lengthSquared = dot(side, side);
  const t = lengthSquared > 0 ? Math.max(0, Math.min(1, dot(subtract(point, a), side) / lengthSquared)) : 0;
  return add(a, scale(side, t));
}

/** Shots stay in the log at least this long, so every bot sees each shot. */
const SHOT_LOG_SECONDS = 5;

export interface GameOptions {
  /**
   * Per-bot changes to the bot profile from the settings: entry 0 is the first bot. Missing
   * entries and fields use the settings.
   */
  botProfiles?: readonly Partial<BotProfile>[];
  /** What bots can see; everything by default. */
  vision?: VisionRules;
  /** Bot memory in limited-vision modes; otherwise it scales with the bot's level. */
  memorySeconds?: number;
  /** The kinds of crate that can appear, if crates are on; by default, every kind the settings leave on. */
  crates?: readonly CrateModule[];
}

/** The bot profile the settings describe. */
export function profileFromConfig(config: GameConfig): BotProfile {
  return {
    algorithm: config.bots.algorithm,
    level: config.bots.level,
    distance: config.bots.distance / 100,
    activity: config.bots.activity / 100
  };
}

export class Game {
  readonly config: GameConfig;
  readonly arena: Arena;
  readonly clock: MatchClock;
  readonly tanks: Tank[] = [];
  beams: Beam[] = [];
  explosions: Explosion[] = [];
  /** Null unless adaptive difficulty is enabled. */
  readonly adaptive: AdaptiveDifficulty | null;
  private readonly random: Random;
  private readonly agents = new Map<number, BotAgent>();
  private readonly services: BotServices;
  private readonly moved = new Map<number, boolean>();
  private readonly shots: ShotEvent[] = [];
  private readonly shotListeners = new Set<ShotListener>();
  private readonly awareness = new Map<number, BotAwareness>();
  /** Null when crates are off. */
  private readonly crateSpawner: CrateSpawner | null = null;
  private readonly mirages: MirageField;
  private shotCount = 0;
  /** Simulated seconds since the match started. */
  time = 0;

  constructor(config: GameConfig, random: Random = Math.random, arena?: Arena, options: GameOptions = {}) {
    this.config = validateConfig(config);
    this.clock = new MatchClock(config.match.durationSeconds);
    this.random = random;
    this.arena = arena ?? createArena(config, random);
    this.services = new BotServices(this.arena, config.tank.radius, config.laser.maxBounces);
    const defaults = profileFromConfig(config);
    const vision = options.vision ?? FULL_VISION;

    for (let id = 0; id <= config.bots.count; id++) {
      const position = findSpawn(this.arena, config.tank.radius, this.tanks.map((tank) => tank.position), random, config.arena.placementAttempts);

      if (!position) {
        throw new Error("Could not place all tanks. Reduce obstacle or bot count in settings.");
      }

      this.tanks.push({
        id,
        name: NAMES[id] ?? `BOT ${id}`,
        color: COLORS[id % COLORS.length],
        position,
        angle: randomBetween(random, 0, Math.PI * 2),
        score: 0,
        alive: true,
        respawnIn: 0,
        protection: config.tank.spawnProtectionSeconds,
        cooldown: id === 0 ? 0 : config.tank.spawnProtectionSeconds +
          randomBetween(random, 0, config.laser.cooldownSeconds),
        reloadSeconds: config.laser.cooldownSeconds,
        spawnedAt: 0,
        modifier: null,
        seen: 1,
        exposedUntil: -Infinity
      });

      if (id > 0) {
        const profile = { ...defaults, ...options.botProfiles?.[id - 1] };
        validateProfile(profile);
        this.agents.set(id, new BotAgent(id, profile, random, vision, options.memorySeconds));
      }
    }

    this.mirages = new MirageField(this.arena, config, random, (from, to) => this.services.route(from, to));

    if (config.crates.enabled) {
      const off = new Set(config.crates.disabled);
      const kinds = options.crates ?? crateModules().filter((kind) => !off.has(kind.id));
      this.crateSpawner = new CrateSpawner(config, this.arena, random, () => kinds);
    }

    const levels = [...this.agents.values()].map((agent) => agent.profile.level);
    this.adaptive = config.bots.adaptive && levels.length ? new AdaptiveDifficulty(0, Math.max(...levels)) : null;
  }

  /** The crates lying in the arena; what they hold is for the game alone. */
  get crates(): readonly Crate[] {
    return this.crateSpawner?.crates ?? [];
  }

  /** The level a bot currently plays at (its chosen level, unless adaptive difficulty lowered it). */
  botLevel(id: number): number | null {
    const agent = this.agents.get(id);
    return agent ? this.adaptive?.level(agent.profile.level) ?? agent.profile.level : null;
  }

  /** What a bot's algorithm is doing, if it says; for debugging and tuning. */
  botState(id: number): BrainState | null {
    return this.agents.get(id)?.describe() ?? null;
  }

  /** The profile a bot was created with. */
  botProfile(id: number): Readonly<BotProfile> | null {
    return this.agents.get(id)?.profile ?? null;
  }

  /** Calls `listener` for every shot fired from now on. Returns a function that stops the calls. */
  onShot(listener: ShotListener): () => void {
    this.shotListeners.add(listener);
    return () => {
      this.shotListeners.delete(listener);
    };
  }

  /** Tracks what tank `id` can see, for a game-mode display. */
  watch(id: number, perception: Perception, memorySeconds: number): BotAwareness {
    const tank = this.tanks.find((item) => item.id === id);

    if (!tank) {
      throw new Error(`Cannot watch tank ${id}: there is no such tank.`);
    }

    const awareness = new BotAwareness(tank, perception, memorySeconds, this.config.tank.radius);
    this.awareness.set(id, awareness);
    return awareness;
  }

  /** What tank `id` knows of the others, if its awareness is tracked. */
  awarenessOf(id: number): BotAwareness | undefined {
    return this.awareness.get(id);
  }

  update(dt: number, controls: Controls, elapsedSeconds = dt): void {
    if (!Number.isFinite(dt) || dt < 0 || !Number.isFinite(elapsedSeconds) || elapsedSeconds < 0) {
      throw new RangeError("Update times must be finite nonnegative numbers.");
    }

    if (dt === 0 || elapsedSeconds === 0 || this.clock.finished) {
      return;
    }

    const activeTime = Math.min(dt, elapsedSeconds, this.clock.remaining ?? Infinity);
    // Substeps prevent movement from tunneling through thin obstacles on slow frames.
    // Turbo makes some tanks faster.
    const boost = Math.max(1, ...this.tanks.map((tank) => tank.modifier?.crate.speed?.drive ?? 1));
    const fastest = Math.max(this.config.tank.speed, this.config.tank.reverseSpeed) * boost;
    const steps = Math.ceil(activeTime / Math.min(0.05, this.config.tank.radius / fastest));

    if (steps > 10000) {
      throw new RangeError("Update interval requires too many simulation steps.");
    }

    const step = activeTime / steps;

    for (let index = 0; index < steps; index++) {
      this.updateStep(step, controls);
    }

    this.clock.advance(elapsedSeconds);
  }

  private updateStep(dt: number, controls: Controls): void {
    this.time += dt;
    this.services.tick(dt);
    this.adaptive?.update(this.time);

    for (const beam of this.beams) {
      beam.life -= dt;
    }

    this.beams = this.beams.filter((beam) => beam.life > 0);

    for (const explosion of this.explosions) {
      explosion.life -= dt;
    }

    this.explosions = this.explosions.filter((explosion) => explosion.life > 0);

    while (this.shots.length && this.shots[0].time < this.time - SHOT_LOG_SECONDS) {
      this.shots.shift();
    }

    for (const tank of this.tanks) {
      tank.seen = cloakVisibility(tank.modifier, tank.exposedUntil, this.time);
    }

    const world: BotWorld = {
      time: this.time,
      config: this.config,
      tanks: this.tanks,
      shots: this.shots,
      services: this.services
    };
    // Phantoms move, and those a tank ran into vanish, before anyone looks.
    this.showPops(this.mirages.update(this.time, dt, this.tanks));

    for (const [id, awareness] of this.awareness) {
      if (id === 0) {
        awareness.observe(this.tanksSeenBy(id), this.time);
      }
    }

    for (const tank of this.tanks) {
      tank.cooldown = Math.max(0, tank.cooldown - dt);
      tank.protection = Math.max(0, tank.protection - dt);
      const agent = this.agents.get(tank.id);
      const level = agent ? this.botLevel(tank.id) as number : 0;
      // A bot with a Mirage sees its phantoms among the tanks.
      const phantoms = this.mirages.seenBy(tank.id);
      agent?.observe(phantoms.length ? { ...world, tanks: [...this.tanks, ...phantoms] } : world, tank.position, level);

      if (!tank.alive) {
        tank.respawnIn -= dt;

        if (tank.respawnIn <= 0) {
          this.respawn(tank);
        }

        continue;
      }

      if (!agent) {
        const { drive, turn } = controls.stick
          ? steer(tank.angle, controls.stick, this.config.tank.turnSpeed, dt)
          : { drive: Number(controls.forward) - Number(controls.backward), turn: Number(controls.right) - Number(controls.left) };
        this.move(tank, drive, turn, dt);

        if (controls.fire) {
          this.fire(tank);
        }

        continue;
      }

      const input = agent.act(world, {
        id: tank.id,
        position: tank.position,
        angle: tank.angle,
        cooldown: tank.cooldown,
        protection: tank.protection,
        moved: this.moved.get(tank.id) ?? true
      }, level, dt);
      this.moved.set(tank.id, this.move(tank, input.drive, input.turn, dt));

      if (input.fire) {
        this.fire(tank);
      }
    }

    this.collectCrates(dt);
  }

  /** Runs down timed modifiers of living tanks, and hands crates to the tanks that reached them. */
  private collectCrates(dt: number): void {
    for (const tank of this.tanks) {
      if (tank.alive && tank.modifier) {
        tank.modifier = tickModifier(tank.modifier, dt);
      }
    }

    for (const { tankId, crate } of this.crateSpawner?.update(this.time, dt, this.tanks) ?? []) {
      this.pickUp(tankId, crate);
    }
  }

  private pickUp(tankId: number, crate: Pickup["crate"]): void {
    const tank = this.tanks.find((item) => item.id === tankId);

    if (tank) {
      tank.modifier = modifierFrom(crate.contents, this.config.crates);
    }
  }

  private move(tank: Tank, drive: number, turn: number, dt: number): boolean {
    const boost = tank.modifier?.crate.speed;
    tank.angle += turn * this.config.tank.turnSpeed * (boost?.turn ?? 1) * dt;
    const speed = (drive >= 0 ? this.config.tank.speed : this.config.tank.reverseSpeed) * (boost?.drive ?? 1);
    const intended = scale(fromAngle(tank.angle), drive * speed * dt);
    let delta = intended;

    for (let attempt = 0; attempt < 3; attempt++) {
      const next = add(tank.position, delta);

      if (this.canOccupy(tank, next)) {
        tank.position = next;
        tank.tread = (tank.tread ?? 0) + dot(delta, fromAngle(tank.angle));
        return length(delta) >= length(intended) * 0.25;
      }

      // Bumping into a tank gives both away if cloaked.
      for (const other of this.tanks) {
        if (other !== tank && other.alive && distance(next, other.position) < this.config.tank.radius * 2) {
          this.expose(tank);
          this.expose(other);
        }
      }

      const normal = attempt < 2 ? this.contactNormal(tank, next) : null;
      const into = normal ? dot(delta, normal) : 0;

      if (!normal || into >= 0) {
        return false;
      }

      // Pushing into a wall (or a tank) at an angle, the tank scrapes along it, slower the more squarely it pushes,
      // and slowly swings round to line up with it. Pushing squarely, it just stops.
      const along = subtract(delta, scale(normal, into));
      const across = length(along) / length(delta);

      if (attempt === 0) {
        this.swingAlong(tank, delta, normal, length(intended) / Math.max(1e-9, this.config.tank.speed * dt), dt);
      }

      const scrape = scale(along, across ** SCRAPE_EXPONENT);

      if (length(scrape) < length(intended) * 1e-3) {
        return false;
      }

      delta = add(scrape, scale(normal, 1e-7));
    }

    return false;
  }

  /**
   * Turns a tank pushing (`delta`, at `push` of full speed) into a surface with the `normal`, so that its motion
   * swings toward running along the surface: fastest at 45°, not at all when pushing squarely or running along it.
   */
  private swingAlong(tank: Tank, delta: Vector, normal: Vector, push: number, dt: number): void {
    const motion = normalize(delta);
    const squareness = -dot(motion, normal);
    const along = subtract(motion, scale(normal, dot(motion, normal)));
    const slant = length(along);

    if (squareness <= 0 || slant < 1e-6) {
      return;
    }

    // sin 2θ, where θ is the angle between the motion and square on.
    const strength = 2 * squareness * slant;
    const side = Math.sign(motion.x * along.y - motion.y * along.x);
    tank.angle += side * ALIGN_SPEED * strength * Math.min(1, push) * dt;
  }

  /** Every tank as tank `viewerId` sees them: the real ones, and its phantoms if it has a Mirage. */
  tanksSeenBy(viewerId: number): readonly Tank[] {
    const phantoms = this.mirages.seenBy(viewerId);
    return phantoms.length ? [...this.tanks, ...phantoms] : this.tanks;
  }

  /** Every phantom, of every tank with a Mirage; each is seen only by its viewer (see `tanksSeenBy`). */
  get phantoms(): readonly Phantom[] {
    return this.mirages.all();
  }

  /** Phantoms fizzle out where they vanish, for their viewer's eyes only. */
  private showPops(pops: readonly Pop[]): void {
    for (const { phantom } of pops) {
      this.explosions.push({
        kind: "fizzle", viewerId: phantom.viewerId, position: { ...phantom.tank.position },
        radius: this.config.tank.radius, color: phantom.tank.color, life: FIZZLE_SECONDS, duration: FIZZLE_SECONDS
      });
    }
  }

  /** A cloaked tank that gives itself away stays visible for the Fog of War beam reveal time. */
  private expose(tank: Tank): void {
    tank.exposedUntil = Math.max(tank.exposedUntil, this.time + this.config.fog.revealSeconds);
    tank.seen = cloakVisibility(tank.modifier, tank.exposedUntil, this.time);
  }

  private canOccupy(tank: Tank, position: Vector): boolean {
    return isFree(this.arena, position, this.config.tank.radius) && this.tanks.every((other) =>
      other === tank || !other.alive || distance(position, other.position) >= this.config.tank.radius * 2);
  }

  private contactNormal(tank: Tank, next: Vector): Vector | null {
    const radius = this.config.tank.radius;
    let deepest = 0;
    let contact: ((from: Vector) => Vector) | null = null;

    for (const wall of this.arena.walls) {
      const overlap = radius - distance(next, closestPoint(next, wall));

      if (overlap > deepest) {
        deepest = overlap;
        contact = (from) => closestPoint(from, wall);
      }
    }

    for (const other of this.tanks) {
      const overlap = other !== tank && other.alive ? radius * 2 - distance(next, other.position) : 0;

      if (overlap > deepest) {
        deepest = overlap;
        contact = () => other.position;
      }
    }

    if (!contact) {
      return null;
    }

    const away = normalize(subtract(tank.position, contact(tank.position)));
    return away.x === 0 && away.y === 0 ? null : away;
  }

  fire(tank: Tank): boolean {
    if (!this.tanks.includes(tank)) {
      throw new Error("Cannot fire a tank that does not belong to this game.");
    }

    if (this.clock.finished || !tank.alive || tank.protection > 0 || tank.cooldown > 0) {
      return false;
    }

    tank.reloadSeconds = this.config.laser.cooldownSeconds * (tank.modifier?.crate.reload ?? 1);
    tank.cooldown = tank.reloadSeconds;
    // Firing gives away a cloaked tank for a while.
    this.expose(tank);
    const targets = this.tanks.filter((other) => other.alive && other.protection <= 0)
      .map((other) => ({
        id: other.id,
        position: other.position,
        radius: this.config.tank.radius,
        // Mirrors turn beams aside; shields take the hit.
        ...(other.modifier?.crate.mirror ? { deflect: "mirror" as const } : {}),
        ...(other.modifier?.crate.shield ? { shield: true } : {})
      }));
    // A crate's modifier may change the shot: more beams, wider ones, explosions.
    const crate = tank.modifier?.crate;
    const bend = crate?.bounce;
    const firing = crate?.fire ?? standardFiring;
    const volley = firing({
      shooterId: tank.id,
      origin: tank.position,
      // A jammed gun shoots off its aim.
      direction: fromAngle(tank.angle + (tank.modifier?.crate.aim?.(this.random) ?? 0)),
      walls: this.arena.walls,
      targets,
      maxBounces: this.config.laser.maxBounces,
      tankRadius: this.config.tank.radius,
      // A skewed gun's beams bounce off at the wrong angles.
      bounce: bend && ((reflected, normal) => bend(reflected, normal, this.random)),
      random: this.random
    });
    // A beam turned by a mirror can come back to its shooter; the mirror is credited.
    const hits = volleyVictims(volley).filter((hit) => hit.id !== hit.by);
    // A shield takes the whole shot (its beams stop on it, its explosions do no harm) and is destroyed.
    const deflections = volley.beams.flatMap((beam) => beam.deflections ?? []);
    const shieldIds = new Set(hits.filter((hit) => this.tanks[hit.id]?.modifier?.crate.shield).map((hit) => hit.id));
    const victims = hits.filter((hit) => !shieldIds.has(hit.id));
    const visible = this.config.laser.visibleSeconds;

    // A tank whose mirror turned a beam aside, or whose shield took it, shows it while the beam can be seen, so
    // everyone sees why.
    for (const id of new Set([...deflections.map((deflection) => deflection.id), ...shieldIds])) {
      const guard = this.tanks[id]?.modifier?.crate;

      if (guard) {
        this.explosions.push({
          kind: "guard", guard, followId: id, position: { ...this.tanks[id].position }, radius: this.config.tank.radius,
          color: this.tanks[id].color, life: visible, duration: visible
        });
      }
    }

    for (const beam of volley.beams) {
      this.shots.push({ sequence: this.shotCount++, shooterId: tank.id, time: this.time, points: beam.points });
      this.beams.push({
        points: beam.points, color: tank.color, life: visible, duration: visible, radius: beam.radius,
        ...(beam.thin ? { thin: true } : {})
      });

      // A bounce that went off its proper angle sparks, with a ghost of the path it should have taken.
      for (const bent of beam.bends ?? []) {
        const duration = Math.max(visible, SKEW_SECONDS);
        this.explosions.push({
          kind: "skew", position: { ...bent.point }, radius: this.config.tank.radius, color: tank.color,
          life: duration, duration, ideal: bent.ideal, actual: bent.actual
        });
      }
    }

    for (const blast of volley.blasts) {
      const duration = Math.max(visible, blast.seconds ?? EXPLOSION_SECONDS);
      this.explosions.push({ position: blast.position, radius: blast.radius, color: tank.color, life: duration, duration });
    }

    // Like beams clearing Fog of War, a beam passing by gives away a cloaked tank.
    for (const other of this.tanks) {
      if (other.alive && other.modifier?.crate.cloak &&
        volley.beams.some((beam) => nearPath(other.position, beam.points, this.config.fog.revealWidth / 2))) {
        this.expose(other);
      }
    }

    for (const id of shieldIds) {
      const holder = this.tanks[id];
      holder.modifier = null;
      this.explosions.push({
        kind: "shield", position: { ...holder.position }, radius: this.config.tank.radius, color: holder.color,
        life: SHIELD_FLASH_SECONDS, duration: SHIELD_FLASH_SECONDS
      });
    }

    const shot: Shot = {
      shooterId: tank.id,
      beams: volley.beams.map((beam) => beam.points),
      hits: victims,
      hitIds: victims.map((hit) => hit.id),
      shieldedIds: [...shieldIds],
      time: this.time
    };

    for (const listener of this.shotListeners) {
      listener(shot);
    }

    // A phantom the shot passes through vanishes: it was never there.
    this.showPops(this.mirages.popBy(volley.beams.map((beam) => beam.points), volley.blasts));

    for (const { id, by } of victims) {
      const victim = this.tanks.find((other) => other.id === id);
      const scorer = this.tanks.find((other) => other.id === by);

      if (victim?.alive && scorer) {
        victim.alive = false;
        victim.respawnIn = this.config.tank.respawnSeconds;
        victim.modifier = victim.modifier && survivingDeath(victim.modifier, this.config.crates);
        this.expose(victim);
        scorer.score += this.config.laser.pointsPerHit;
        this.adaptive?.record(this.time, scorer.id, victim.id);
      }
    }

    // Spent after the shot, so a shot-limited modifier still applies to its last shot.
    tank.modifier = tank.modifier && spendShot(tank.modifier);
    return true;
  }

  private respawn(tank: Tank): void {
    const occupied = this.tanks.filter((other) => other.alive).map((other) => other.position);
    const position = findSpawn(this.arena, this.config.tank.radius, occupied, this.random, this.config.arena.placementAttempts);

    if (!position) {
      // Retry next frame if the arena is temporarily occupied.
      tank.respawnIn = 0;
      return;
    }

    tank.position = position;
    tank.angle = randomBetween(this.random, 0, Math.PI * 2);
    tank.alive = true;
    tank.protection = this.config.tank.spawnProtectionSeconds;
    tank.spawnedAt = this.time;
    tank.cooldown = tank.id === 0
      ? 0
      : tank.protection + randomBetween(this.random, 0, this.config.laser.cooldownSeconds / 3);
    this.agents.get(tank.id)?.respawned();
  }
}

function validateProfile(profile: BotProfile): void {
  brainModule(profile.algorithm);

  if (!Number.isFinite(profile.level) || profile.level < MIN_LEVEL || profile.level > MAX_LEVEL) {
    throw new Error(`Bot level must be between ${MIN_LEVEL} and ${MAX_LEVEL}.`);
  }

  for (const key of ["distance", "activity"] as const) {
    if (!Number.isFinite(profile[key]) || profile[key] < 0 || profile[key] > 1) {
      throw new Error(`Bot ${key} must be between 0 and 1.`);
    }
  }
}
