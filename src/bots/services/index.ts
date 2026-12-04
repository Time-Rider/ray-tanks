import type { Arena } from "../../arena.ts";
import { distance, type Vector } from "../../geometry.ts";
import type { LaserTarget } from "../../laser.ts";
import { findPath, smoothPath } from "../../navigation.ts";
import { buildExposureMap, type ExposureMap } from "./exposure.ts";
import { findShots, sweepShots, type ShotPlan } from "./shots.ts";

export { exposureAt, UNREACHABLE, type ExposureMap } from "./exposure.ts";
export { hitChance, type ShotPlan } from "./shots.ts";

/** Refills at a steady rate and lets expensive work run only while it has tokens. */
class Budget {
  private tokens: number;
  private readonly perSecond: number;
  private readonly burst: number;

  constructor(perSecond: number, burst: number) {
    this.perSecond = perSecond;
    this.burst = burst;
    this.tokens = burst;
  }

  refill(seconds: number): void {
    this.tokens = Math.min(this.burst, this.tokens + seconds * this.perSecond);
  }

  take(): boolean {
    if (this.tokens < 1) {
      return false;
    }

    this.tokens--;
    return true;
  }
}

interface CachedExposure {
  map: ExposureMap;
  time: number;
}

/** Exposure maps use cells about a tank wide, and plan at most this many bounces. */
const EXPOSURE_BOUNCES = 2;
const EXPOSURE_REUSE_DISTANCE = 0.75;
const EXPOSURE_FALLBACK_DISTANCE = 2.5;
const EXPOSURE_LIFETIME = 1.5;
const EXPOSURE_CACHE_SIZE = 48;
const SWEEP_RAYS = 360;
const EXPOSURE_RAYS = 180;

/**
 * Map knowledge shared by every bot in a match. Results are cached and the expensive ones are
 * rationed per second of game time, so many bots cannot stall a frame; when the ration is used
 * up, callers get an older nearby result or a cheaper one.
 */
export class BotServices {
  private time = 0;
  private readonly exposures: CachedExposure[] = [];
  /** Exposure maps and bank-shot sweeps share one ration: one per step at most, 12 per second. */
  private readonly heavyWork = new Budget(12, 1);

  readonly arena: Arena;
  readonly tankRadius: number;
  readonly laserBounces: number;

  constructor(arena: Arena, tankRadius: number, laserBounces: number) {
    this.arena = arena;
    this.tankRadius = tankRadius;
    this.laserBounces = laserBounces;
  }

  /** Advances the ration clock; called once per simulation step. */
  tick(seconds: number): void {
    this.time += seconds;
    this.heavyWork.refill(seconds);
  }

  /**
   * Waypoints for a tank from `start` to `goal`, or null if there is none. Smoothed routes skip
   * grid waypoints that can be cut straight across.
   */
  route(start: Vector, goal: Vector, smooth = true): Vector[] | null {
    const path = findPath(this.arena, start, goal, this.tankRadius);
    return path && smooth ? smoothPath(this.arena, start, path, this.tankRadius) : path;
  }

  /** How easily each part of the arena can be hit from `source` (and, equally, can hit it). */
  exposure(source: Vector): ExposureMap | null {
    const cellSize = this.tankRadius * 2;
    let fallback: CachedExposure | null = null;

    for (const cached of this.exposures) {
      const gap = distance(cached.map.source, source);

      if (gap <= cellSize * EXPOSURE_REUSE_DISTANCE && this.time - cached.time <= EXPOSURE_LIFETIME) {
        return cached.map;
      }

      if (gap <= cellSize * EXPOSURE_FALLBACK_DISTANCE &&
        (!fallback || distance(fallback.map.source, source) > gap)) {
        fallback = cached;
      }
    }

    if (!this.heavyWork.take()) {
      return fallback?.map ?? null;
    }

    const map = buildExposureMap(this.arena, { ...source }, Math.min(this.laserBounces, EXPOSURE_BOUNCES), cellSize, EXPOSURE_RAYS);
    this.exposures.unshift({ map, time: this.time });
    this.exposures.length = Math.min(this.exposures.length, EXPOSURE_CACHE_SIZE);
    return map;
  }

  /** Direct and single-bounce ways to hit the targets from `origin` (exact and fairly cheap). */
  shots(origin: Vector, shooterId: number, targets: LaserTarget[], maxBounces: number): ShotPlan[] {
    return findShots(origin, shooterId, targets, this.arena.walls, {
      maxBounces: Math.min(maxBounces, this.laserBounces, 1)
    });
  }

  /**
   * Ways to hit the targets with two or more bounces, found by a costly sweep. Returns null when
   * the ration is used up; callers should try again at their next decision.
   */
  bankShots(origin: Vector, shooterId: number, targets: LaserTarget[], maxBounces: number): ShotPlan[] | null {
    const bounces = Math.min(maxBounces, this.laserBounces);

    if (bounces < 2) {
      return [];
    }

    if (!this.heavyWork.take()) {
      return null;
    }

    return sweepShots(origin, shooterId, targets, this.arena.walls, bounces, SWEEP_RAYS);
  }
}
