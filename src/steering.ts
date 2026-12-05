import { angleDifference, turnToward } from "./bots/controls.ts";

/**
 * A touch stick, in arena directions (which are screen directions: the arena is never rotated). The tank turns to
 * face where the stick points; `drive` is how hard it is pushed past the part that only aims, from 0 to 1.
 */
export interface Stick {
  /** Radians: 0 points right, increasing clockwise on screen. */
  angle: number;
  /** 0 turns the tank in place, to aim; 1 drives at full speed. */
  drive: number;
}

/** A stick pointing further than this from the tank's heading backs the tank up instead of turning it around. */
export const REVERSE_ANGLE = Math.PI * 2 / 3;

/**
 * The drive and turn input (each -1 to 1, as for bots) that steers a tank heading at `angle` by the stick, for a
 * step of `dt` seconds. The tank turns to face the stick, driving as it comes round; with the stick pointing
 * behind it, it turns its back to the stick and reverses. Either way it keeps turning the same way once started,
 * so it does not hesitate between the two.
 */
export function steer(angle: number, stick: Stick, turnSpeed: number, dt: number): { drive: number; turn: number } {
  const reverse = Math.abs(angleDifference(angle, stick.angle)) > REVERSE_ANGLE;
  const target = reverse ? stick.angle + Math.PI : stick.angle;
  // Full speed when facing the target, less while coming round, none while it is more than a right angle away.
  const facing = Math.max(0, Math.cos(angleDifference(angle, target)));
  return {
    drive: stick.drive * facing * (reverse ? -1 : 1),
    turn: turnToward(angle, target, turnSpeed, dt)
  };
}
