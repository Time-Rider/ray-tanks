import { randomBetween } from "../../arena.ts";
import { add, dot, fromAngle, normalize, scale, subtract } from "../../geometry.ts";
import { barrel } from "../guns.ts";
import type { CrateModule } from "../types.ts";

/** How far off the proper angle each bounce goes, in degrees: a random amount in this range, to either side. */
export const SKEW_DEGREES = [20, 35] as const;
/** A skewed bounce leaves the wall at least this steeply, in degrees, so it never runs along or into it. */
export const MIN_WALL_DEGREES = 5;

const radians = (degrees: number) => degrees * Math.PI / 180;

/**
 * Skew: the holder's beams bounce off walls at the wrong angle, 20–35° off to a random side. Direct shots are
 * unaffected; bank shots go astray. Each bent bounce sparks and shows a ghost of the proper path.
 */
export const skew: CrateModule = {
  id: "skew",
  name: "Skew",
  description: `Your beams bounce off walls ${SKEW_DEGREES[0]}–${SKEW_DEGREES[1]}° off the proper angle, to a random side. Direct shots are fine.`,
  effect: "bad",
  lasts: "shots",
  symbol: "∠",
  drawGun(ctx, radius, time) {
    // A barrel bent out of true, wobbling at the kink.
    barrel(ctx, -radius * 0.1, 0, radius * 0.85, radius * 0.38);
    ctx.translate(radius * 0.7, 0);
    ctx.rotate(0.45 + Math.sin(time * 4) * 0.08);
    barrel(ctx, -radius * 0.05, 0, radius * 0.7, radius * 0.34);
  },
  bounce(reflected, normal, random) {
    const off = radians(randomBetween(random, SKEW_DEGREES[0], SKEW_DEGREES[1])) * (random() < 0.5 ? -1 : 1);
    const turned = fromAngle(Math.atan2(reflected.y, reflected.x) + off);
    const steepest = Math.sin(radians(MIN_WALL_DEGREES));

    if (dot(turned, normal) >= steepest) {
      return turned;
    }

    // Turned too far toward the wall: leave it at the shallowest angle allowed instead.
    const along = normalize(subtract(turned, scale(normal, dot(turned, normal))));
    return normalize(add(scale(along, Math.cos(radians(MIN_WALL_DEGREES))), scale(normal, steepest)));
  }
};
