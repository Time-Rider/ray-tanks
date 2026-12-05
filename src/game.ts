import { validateConfig, type GameConfig } from "./config.ts";
import { createArena, findSpawn, isFree, randomBetween, type Arena, type Random } from "./arena.ts";
import {
  add, distance, dot, fromAngle, length, normalize, scale, subtract, type Segment, type Vector
} from "./geometry.ts";
import { traceLaser } from "./laser.ts";
import { MatchClock } from "./match-clock.ts";
import { AdaptiveDifficulty } from "./bots/adaptive.ts";
import { BotAgent, type BotWorld } from "./bots/agent.ts";
import { MAX_LEVEL, MIN_LEVEL } from "./bots/level.ts";
import { brainModule } from "./bots/modules.ts";
import { FULL_VISION, type ShotEvent, type VisionRules } from "./bots/perception.ts";
import { BotServices } from "./bots/services/index.ts";
import type { BotProfile, BrainState } from "./bots/types.ts";
import { BotAwareness } from "./game-modes/bot-awareness.ts";
import type { Perception } from "./game-modes/perception.ts";
import { steer, type Stick } from "./steering.ts";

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
  spawnedAt: number;
}

export interface Beam {
  points: Vector[];
  color: string;
  life: number;
  duration: number;
}

export interface Controls {
  forward: boolean;
  backward: boolean;
  left: boolean;
  right: boolean;
  fire: boolean;
  /** A touch stick steering the tank; while it is held, it takes the place of the four direction keys. */
  stick?: Stick | null;
}

/** A fired laser, reported to listeners even if its beam expires before the next frame is drawn. */
export interface Shot {
  shooterId: number;
  points: readonly Vector[];
  hitId: number | null;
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
  /** Null unless adaptive difficulty is enabled. */
  readonly adaptive: AdaptiveDifficulty | null;
  private readonly random: Random;
  private readonly agents = new Map<number, BotAgent>();
  private readonly services: BotServices;
  private readonly moved = new Map<number, boolean>();
  private readonly shots: ShotEvent[] = [];
  private readonly shotListeners = new Set<ShotListener>();
  private readonly awareness = new Map<number, BotAwareness>();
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
        spawnedAt: 0
      });

      if (id > 0) {
        const profile = { ...defaults, ...options.botProfiles?.[id - 1] };
        validateProfile(profile);
        this.agents.set(id, new BotAgent(id, profile, random, vision, options.memorySeconds));
      }
    }

    const levels = [...this.agents.values()].map((agent) => agent.profile.level);
    this.adaptive = config.bots.adaptive && levels.length ? new AdaptiveDifficulty(0, Math.max(...levels)) : null;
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
    const steps = Math.ceil(activeTime / Math.min(0.05, this.config.tank.radius / Math.max(this.config.tank.speed, this.config.tank.reverseSpeed)));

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

    while (this.shots.length && this.shots[0].time < this.time - SHOT_LOG_SECONDS) {
      this.shots.shift();
    }

    const world: BotWorld = {
      time: this.time,
      config: this.config,
      tanks: this.tanks,
      shots: this.shots,
      services: this.services
    };
    for (const [id, awareness] of this.awareness) {
      if (id === 0) {
        awareness.observe(this.tanks, this.time);
      }
    }

    for (const tank of this.tanks) {
      tank.cooldown = Math.max(0, tank.cooldown - dt);
      tank.protection = Math.max(0, tank.protection - dt);
      const agent = this.agents.get(tank.id);
      const level = agent ? this.botLevel(tank.id) as number : 0;
      agent?.observe(world, tank.position, level);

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
  }

  private move(tank: Tank, drive: number, turn: number, dt: number): boolean {
    tank.angle += turn * this.config.tank.turnSpeed * dt;
    const speed = drive >= 0 ? this.config.tank.speed : this.config.tank.reverseSpeed;
    const intended = scale(fromAngle(tank.angle), drive * speed * dt);
    let delta = intended;

    for (let attempt = 0; attempt < 3; attempt++) {
      const next = add(tank.position, delta);

      if (this.canOccupy(tank, next)) {
        tank.position = next;
        return length(delta) >= length(intended) * 0.25;
      }

      const normal = attempt < 2 ? this.contactNormal(tank, next) : null;
      const into = normal ? dot(delta, normal) : 0;

      if (!normal || into >= 0) {
        return false;
      }

      const along = subtract(delta, scale(normal, into));

      if (length(along) < length(intended) * 1e-3) {
        return false;
      }

      delta = add(along, scale(normal, 1e-7));
    }

    return false;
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

    tank.cooldown = this.config.laser.cooldownSeconds;
    const direction = fromAngle(tank.angle);
    const targets = this.tanks.filter((other) => other.alive && other.protection <= 0)
      .map((other) => ({
        id: other.id,
        position: other.position,
        radius: this.config.tank.radius
      }));
    const trace = traceLaser(tank.position, direction, this.arena.walls, targets, tank.id, this.config.laser.maxBounces);
    this.shots.push({ sequence: this.shotCount++, shooterId: tank.id, time: this.time, points: trace.points });
    const shot = { shooterId: tank.id, points: trace.points, hitId: trace.hitId, time: this.time };
    for (const listener of this.shotListeners) {
      listener(shot);
    }
    this.beams.push({
      points: trace.points,
      color: tank.color,
      life: this.config.laser.visibleSeconds,
      duration: this.config.laser.visibleSeconds
    });

    if (trace.hitId !== null) {
      const victim = this.tanks.find((other) => other.id === trace.hitId);

      if (victim) {
        victim.alive = false;
        victim.respawnIn = this.config.tank.respawnSeconds;
        tank.score += this.config.laser.pointsPerHit;
        this.adaptive?.record(this.time, tank.id, victim.id);
      }
    }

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
