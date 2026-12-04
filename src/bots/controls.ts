import type { Vector } from "../geometry.ts";

/** Signed difference from angle `from` to angle `to`, between -π and π. */
export function angleDifference(from: number, to: number): number {
  return Math.atan2(Math.sin(to - from), Math.cos(to - from));
}

export function headingTo(from: Vector, to: Vector): number {
  return Math.atan2(to.y - from.y, to.x - from.x);
}

/**
 * Turn input that rotates from `angle` toward `target`: full speed while far off, and just
 * enough to land on the target heading in the last step.
 */
export function turnToward(angle: number, target: number, turnSpeed: number, dt: number): number {
  const difference = angleDifference(angle, target);
  return Math.max(-1, Math.min(1, difference / Math.max(1e-9, turnSpeed * dt)));
}
