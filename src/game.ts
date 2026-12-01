import { validateConfig, type GameConfig } from "./config.ts";
import { createArena, findSpawn, isFree, randomBetween, type Arena, type Random } from "./arena.ts";
import { add, distance, fromAngle, scale, type Vector } from "./geometry.ts";
import { traceLaser } from "./laser.ts";
import { MatchClock } from "./match-clock.ts";
import { findPath } from "./navigation.ts";
import { findBotShot } from "./bot-aim.ts";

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
  decisionIn: number;
  drive: number;
  turn: number;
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
}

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

export class Game {
  readonly config: GameConfig;
  readonly arena: Arena;
  readonly clock: MatchClock;
  readonly tanks: Tank[] = [];
  beams: Beam[] = [];
  private readonly random: Random;
  private readonly botPaths = new Map<number, Vector[]>();
  private readonly botAiming = new Map<number, boolean>();

  constructor(config: GameConfig, random: Random = Math.random, arena?: Arena) {
    this.config = validateConfig(config);
    this.clock = new MatchClock(config.match.durationSeconds);
    this.random = random;
    this.arena = arena ?? createArena(config, random);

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
        protection: 0,
        cooldown: id === 0 ? 0 : randomBetween(random, 0, config.laser.cooldownSeconds),
        decisionIn: 0,
        drive: 1,
        turn: 0
      });
    }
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
    for (const beam of this.beams) {
      beam.life -= dt;
    }

    this.beams = this.beams.filter((beam) => beam.life > 0);

    for (const tank of this.tanks) {
      tank.cooldown = Math.max(0, tank.cooldown - dt);
      tank.protection = Math.max(0, tank.protection - dt);

      if (!tank.alive) {
        tank.respawnIn -= dt;

        if (tank.respawnIn <= 0) {
          this.respawn(tank);
        }

        continue;
      }

      if (tank.id === 0) {
        const turn = Number(controls.right) - Number(controls.left);
        const drive = Number(controls.forward) - Number(controls.backward);
        this.move(tank, drive, turn, dt);

        if (controls.fire) {
          this.fire(tank);
        }
      } else {
        this.updateBot(tank, dt);
      }
    }
  }

  private move(tank: Tank, drive: number, turn: number, dt: number): boolean {
    tank.angle += turn * this.config.tank.turnSpeed * dt;
    const speed = drive >= 0 ? this.config.tank.speed : this.config.tank.reverseSpeed;
    const delta = scale(fromAngle(tank.angle), drive * speed * dt);
    const next = add(tank.position, delta);
    const clearOfTanks = this.tanks.every((other) =>
      other === tank || !other.alive || distance(next, other.position) >= this.config.tank.radius * 2);

    if (isFree(this.arena, next, this.config.tank.radius) && clearOfTanks) {
      tank.position = next;
      return true;
    }

    return false;
  }

  private updateBot(tank: Tank, dt: number): void {
    if (this.config.bots.tactical === 1) {
      this.updateTacticalBot(tank, dt);
      return;
    }

    tank.decisionIn -= dt;

    if (tank.decisionIn <= 0) {
      tank.decisionIn = randomBetween(this.random, this.config.bots.decisionMinSeconds, this.config.bots.decisionMaxSeconds);
      tank.drive = this.random() < 0.18 ? -1 : 1;
      tank.turn = randomBetween(this.random, -1, 1);
      const enemies = this.tanks.filter((other) => other.id !== tank.id && other.alive && other.protection <= 0);

      if (enemies.length && this.random() < this.config.bots.aimChance) {
        const target = enemies[Math.floor(this.random() * enemies.length)];
        tank.angle = Math.atan2(target.position.y - tank.position.y, target.position.x - tank.position.x) +
          randomBetween(this.random, -this.config.bots.aimErrorRadians, this.config.bots.aimErrorRadians);
        tank.turn = 0;
      }
    }

    if (!this.move(tank, tank.drive, tank.turn, dt)) {
      tank.turn = this.random() < 0.5 ? -1 : 1;
      tank.drive = -1;
      tank.decisionIn = Math.min(tank.decisionIn, 0.6);
    }

    this.fire(tank);
  }

  private updateTacticalBot(tank: Tank, dt: number): void {
    const opponents = this.tanks.filter((other) => other.id !== tank.id && other.alive);
    tank.decisionIn -= dt;
    const decisionDue = tank.decisionIn <= 0;

    if (decisionDue) {
      tank.decisionIn = randomBetween(this.random, this.config.bots.decisionMinSeconds, this.config.bots.decisionMaxSeconds);
      this.botAiming.set(tank.id, this.random() < this.config.bots.aimChance);
      const target = opponents.reduce<Tank | null>((nearest, candidate) =>
        !nearest || distance(tank.position, candidate.position) < distance(tank.position, nearest.position)
          ? candidate : nearest, null);
      const path = target ? findPath(this.arena, tank.position, target.position, this.config.tank.radius) : null;
      this.botPaths.set(tank.id, path ?? []);

      if (!path) {
        tank.drive = -1;
        tank.turn = this.random() < 0.5 ? -1 : 1;
      }
    }

    if (decisionDue && tank.cooldown <= 0) {
      if (this.botAiming.get(tank.id)) {
        const targets = opponents.filter((other) => other.protection <= 0)
          .map((other) => ({
            id: other.id,
            position: other.position,
            radius: this.config.tank.radius
          }));
        const shot = findBotShot(tank.position, tank.id, targets, this.arena.walls, this.config.laser.maxBounces);

        if (shot) {
          tank.angle = Math.atan2(shot.direction.y, shot.direction.x) +
            randomBetween(this.random, -this.config.bots.aimErrorRadians, this.config.bots.aimErrorRadians);
          this.fire(tank);
        }
      } else {
        this.fire(tank);
      }
    }

    const path = this.botPaths.get(tank.id) ?? [];

    while (path.length > 1 && distance(tank.position, path[0]) < Math.max(4, this.config.tank.radius * 0.4)) {
      path.shift();
    }

    const waypoint = path[0];

    if (!waypoint) {
      this.move(tank, tank.drive, tank.turn, dt);
      return;
    }

    if (path.length === 1 && distance(tank.position, waypoint) < this.config.tank.radius * 2.2) {
      return;
    }

    const targetAngle = Math.atan2(waypoint.y - tank.position.y, waypoint.x - tank.position.x);
    const difference = Math.atan2(Math.sin(targetAngle - tank.angle), Math.cos(targetAngle - tank.angle));
    const turn = Math.max(-1, Math.min(1, difference / (this.config.tank.turnSpeed * dt)));
    const drive = Math.abs(difference) < 0.6 ? 1 : 0;

    if (!this.move(tank, drive, turn, dt)) {
      tank.decisionIn = Math.min(tank.decisionIn, 0.1);
    }
  }

  fire(tank: Tank): boolean {
    if (!this.tanks.includes(tank)) {
      throw new Error("Cannot fire a tank that does not belong to this game.");
    }

    if (this.clock.finished || !tank.alive || tank.cooldown > 0) {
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
    tank.cooldown = 0;
    this.botPaths.delete(tank.id);
    this.botAiming.delete(tank.id);

    if (tank.id !== 0 && this.config.bots.tactical === 1) {
      tank.decisionIn = 0;
    }
  }
}
