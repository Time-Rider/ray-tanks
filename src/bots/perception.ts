import { distance, distanceToSegment, type Vector } from "../geometry.ts";
import type { KnownTank } from "./types.ts";

/**
 * What tanks can see. With no radius everyone sees the whole arena (the normal game). With a
 * radius ("fog of war") a tank sees other tanks only within that distance, but everyone sees
 * every shot: for `revealSeconds` after a shot, tanks within `revealRadius` of the beam's path
 * (including the shooter, where the beam starts) are visible to all. Obstacles never hide tanks.
 * The same rules are meant for drawing the player's view.
 */
export interface VisionRules {
  radius: number | null;
  revealRadius: number;
  revealSeconds: number;
}

export const FULL_VISION: VisionRules = { radius: null, revealRadius: 0, revealSeconds: 0 };

/** The public record of a shot: who fired, when, and the beam's path. */
export interface ShotEvent {
  /** Increases by one with every shot in a match. */
  sequence: number;
  shooterId: number;
  time: number;
  points: Vector[];
}

/** The true state of a tank, as the game knows it. */
export interface TankState {
  id: number;
  position: Vector;
  angle: number;
  alive: boolean;
  protection: number;
  /** How visible the tank is to others, 0 to 1 (a cloaked tank can be invisible); fully by default. */
  seen?: number;
}

/** Whether `position` is within `radius` of the path through `points`. */
export function nearPath(position: Vector, points: readonly Vector[], radius: number): boolean {
  if (points.length === 1) {
    return distance(position, points[0]) <= radius;
  }

  for (let index = 1; index < points.length; index++) {
    if (distanceToSegment(position, { a: points[index - 1], b: points[index] }) <= radius) {
      return true;
    }
  }

  return false;
}

/** Whether `observer` can see `tank` right now under `rules`. */
export function canSee(
  rules: VisionRules, observer: Vector, tank: TankState, shots: readonly ShotEvent[], time: number
): boolean {
  // A cloaked tank that has not given itself away cannot be seen, whatever the rules.
  if (!tank.alive || (tank.seen ?? 1) <= 0) {
    return false;
  }

  if (rules.radius === null || distance(observer, tank.position) <= rules.radius) {
    return true;
  }

  return shots.some((shot) => time - shot.time <= rules.revealSeconds &&
    nearPath(tank.position, shot.points, rules.revealRadius));
}

/**
 * One bot's eyes and memory. Each step it records what it can see, remembers the rest for a
 * while, and estimates when opponents can fire again from the shots it has seen. Whether a tank
 * is alive is public (the leaderboard shows it), so destroyed tanks are forgotten at once and a
 * respawned tank is known to have a loaded gun, but its new position must be seen.
 */
export class Perception {
  private readonly memory = new Map<number, KnownTank>();
  private readonly lastShots = new Map<number, number>();
  private readonly wasAlive = new Map<number, boolean>();
  private lastSequence = -1;

  readonly ownerId: number;
  readonly rules: VisionRules;

  constructor(ownerId: number, rules: VisionRules) {
    this.ownerId = ownerId;
    this.rules = rules;
  }

  /**
   * Updates memory and returns the living opponents the bot sees or still remembers.
   * `shots` holds at least the shots fired since the previous update, in firing order; call
   * this every step, even while the bot's own tank is destroyed, so no shot is missed.
   */
  update(
    observer: Vector, tanks: readonly TankState[], shots: readonly ShotEvent[], time: number,
    cooldownSeconds: number, memorySeconds: number
  ): KnownTank[] {
    for (const shot of shots) {
      if (shot.sequence > this.lastSequence) {
        this.lastShots.set(shot.shooterId, shot.time);
        this.lastSequence = shot.sequence;
      }
    }

    const result: KnownTank[] = [];

    for (const tank of tanks) {
      if (tank.id === this.ownerId) {
        continue;
      }

      if (!tank.alive) {
        this.memory.delete(tank.id);
        this.wasAlive.set(tank.id, false);
        continue;
      }

      if (this.wasAlive.get(tank.id) === false) {
        // Respawned: its gun is loaded and its old position is meaningless.
        this.lastShots.delete(tank.id);
      }

      this.wasAlive.set(tank.id, true);
      const lastShot = this.lastShots.get(tank.id);
      const readyIn = lastShot === undefined ? 0 : Math.max(0, lastShot + cooldownSeconds - time);
      let known = this.memory.get(tank.id);

      if (canSee(this.rules, observer, tank, shots, time)) {
        known = {
          id: tank.id,
          position: { ...tank.position },
          angle: tank.angle,
          visible: true,
          seenAt: time,
          protected: tank.protection > 0,
          readyIn
        };
        this.memory.set(tank.id, known);
      } else if (known && time - known.seenAt <= memorySeconds) {
        known = { ...known, visible: false, readyIn };
        this.memory.set(tank.id, known);
      } else {
        this.memory.delete(tank.id);
        known = undefined;
      }

      if (known) {
        result.push(known);
      }
    }

    return result;
  }
}
