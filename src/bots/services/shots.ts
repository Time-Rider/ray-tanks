import {
  dot, normalize, raySegment, scale, subtract, type Segment, type Vector
} from "../../geometry.ts";
import { traceLaser, type LaserTarget } from "../../laser.ts";
import { castBeam, wallSetFor } from "./raycast.ts";

/** A way to hit one target: the heading to fire at and how forgiving that heading is. */
export interface ShotPlan {
  targetId: number;
  /** Heading in radians. Centred in the range of headings that hit. */
  angle: number;
  reflections: number;
  /** Angular width of the range of headings that hit the same target the same way. */
  window: number;
}

const TAU = Math.PI * 2;
const MAX_HALF_WINDOW = 0.35;

function headingHits(
  origin: Vector, angle: number, walls: Segment[], targets: LaserTarget[], shooterId: number,
  targetId: number, reflections: number
): boolean {
  const trace = traceLaser(origin, { x: Math.cos(angle), y: Math.sin(angle) }, walls, targets, shooterId, reflections);
  return trace.hitId === targetId && trace.reflections === reflections;
}

/** Finds how far the heading can turn in one direction and still hit (bisection). */
function edge(
  origin: Vector, angle: number, sign: 1 | -1, walls: Segment[], targets: LaserTarget[], shooterId: number,
  targetId: number, reflections: number
): number {
  let inside = 0;
  let outside = MAX_HALF_WINDOW;

  if (headingHits(origin, angle + sign * outside, walls, targets, shooterId, targetId, reflections)) {
    return outside;
  }

  for (let step = 0; step < 7; step++) {
    const middle = (inside + outside) / 2;

    if (headingHits(origin, angle + sign * middle, walls, targets, shooterId, targetId, reflections)) {
      inside = middle;
    } else {
      outside = middle;
    }
  }

  return inside;
}

/** Re-centres a hitting heading in its window and measures the window. */
function measure(
  origin: Vector, angle: number, walls: Segment[], targets: LaserTarget[], shooterId: number,
  targetId: number, reflections: number
): ShotPlan {
  const left = edge(origin, angle, -1, walls, targets, shooterId, targetId, reflections);
  const right = edge(origin, angle, 1, walls, targets, shooterId, targetId, reflections);
  return {
    targetId,
    angle: angle + (right - left) / 2,
    reflections,
    window: left + right
  };
}

/**
 * Direct and single-bounce shots found exactly by aiming at the target, or at its mirror image
 * in each wall (the "method of images" used for billiards and optics).
 */
function mirrorShots(
  origin: Vector, shooterId: number, targets: LaserTarget[], walls: Segment[], maxBounces: number
): ShotPlan[] {
  const plans: ShotPlan[] = [];

  for (const target of targets) {
    if (target.id === shooterId) {
      continue;
    }

    const direct = Math.atan2(target.position.y - origin.y, target.position.x - origin.x);

    if (headingHits(origin, direct, walls, targets, shooterId, target.id, 0)) {
      plans.push(measure(origin, direct, walls, targets, shooterId, target.id, 0));
    }

    if (maxBounces < 1) {
      continue;
    }

    for (const wall of walls) {
      const side = subtract(wall.b, wall.a);
      const normal = normalize({ x: -side.y, y: side.x });

      if (normal.x === 0 && normal.y === 0) {
        continue;
      }

      const offset = dot(subtract(target.position, wall.a), normal);

      if (dot(subtract(origin, wall.a), normal) * offset <= 0) {
        continue;
      }

      const mirrored = subtract(target.position, scale(normal, 2 * offset));
      const direction = normalize(subtract(mirrored, origin));

      if (!raySegment(origin, direction, wall)) {
        continue;
      }

      const angle = Math.atan2(direction.y, direction.x);

      if (headingHits(origin, angle, walls, targets, shooterId, target.id, 1)) {
        plans.push(measure(origin, angle, walls, targets, shooterId, target.id, 1));
      }
    }
  }

  return plans;
}

/**
 * Shots with two or more bounces, found by sweeping a fan of headings and keeping runs of
 * neighbouring headings that hit the same target with the same number of bounces. Each run is
 * then re-measured with `traceLaser`, the game's own beam.
 */
export function sweepShots(
  origin: Vector, shooterId: number, targets: LaserTarget[], walls: Segment[], maxBounces: number, rays: number
): ShotPlan[] {
  const plans: ShotPlan[] = [];
  const step = TAU / rays;
  let run: { targetId: number; reflections: number; start: number; length: number } | null = null;
  const close = () => {
    if (run && run.reflections >= 2) {
      const centre = (run.start + (run.length - 1) / 2) * step;
      plans.push(measure(origin, centre, walls, targets, shooterId, run.targetId, run.reflections));
    }

    run = null;
  };

  const wallSet = wallSetFor(walls);
  const circles = targets.filter((target) => target.id !== shooterId)
    .map((target) => ({ id: target.id, x: target.position.x, y: target.position.y, radius: target.radius }));

  for (let index = 0; index < rays; index++) {
    const angle = index * step;
    const trace = castBeam(wallSet, origin.x, origin.y, Math.cos(angle), Math.sin(angle), maxBounces, circles);

    if (trace.hitId !== null && run && run.targetId === trace.hitId && run.reflections === trace.reflections) {
      run.length++;
      continue;
    }

    close();

    if (trace.hitId !== null) {
      run = { targetId: trace.hitId, reflections: trace.reflections, start: index, length: 1 };
    }
  }

  close();
  return plans;
}

export interface ShotSearch {
  /** Most reflections to plan; the laser's own limit still applies. */
  maxBounces: number;
  /** Headings tried by the sweep for shots with two or more bounces. */
  rays?: number;
}

/**
 * Every distinct way to hit each target from `origin`, up to `maxBounces` reflections.
 * Other targets block shots, so a plan only counts if the intended target is hit first.
 */
export function findShots(
  origin: Vector, shooterId: number, targets: LaserTarget[], walls: Segment[], search: ShotSearch
): ShotPlan[] {
  const plans = mirrorShots(origin, shooterId, targets, walls, search.maxBounces);

  if (search.maxBounces >= 2) {
    plans.push(...sweepShots(origin, shooterId, targets, walls, search.maxBounces, search.rays ?? 720));
  }

  return plans;
}

/**
 * Chance that a heading chosen with a uniform random error of up to `aimError` radians still
 * lands inside the shot's window.
 */
export function hitChance(plan: ShotPlan, aimError: number): number {
  return aimError <= 0 ? 1 : Math.min(1, plan.window / 2 / aimError);
}
