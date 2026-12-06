import { add, scale } from "../../geometry.ts";
import { standardBeam } from "../../shot.ts";
import { barrel } from "../guns.ts";
import type { CrateModule } from "../types.ts";

/**
 * How far each beam starts from the tank's center, sideways, in tank radii. Under 1, so the gap between the beams
 * is narrower than a tank: a tank straight ahead is always hit.
 */
export const TWIN_OFFSET = 0.35;

/**
 * Twin beam: two parallel normal beams, one from each side of the barrel. After bounces they may part ways; each
 * destroys the first tank it hits.
 */
export const twinBeam: CrateModule = {
  id: "twin-beam",
  name: "Twin beam",
  description: "Fires two parallel beams, one from each side of the tank, each bouncing on its own.",
  effect: "good",
  lasts: "shots",
  symbol: "⇉",
  drawGun(ctx, radius) {
    // Two barrels, one for each beam.
    for (const side of [-1, 1]) {
      barrel(ctx, -radius * 0.1, side * radius * TWIN_OFFSET, radius * 1.45, radius * 0.26);
    }
  },
  fire(context) {
    const side = scale({ x: -context.direction.y, y: context.direction.x }, context.tankRadius * TWIN_OFFSET);
    return {
      beams: [standardBeam(context, add(context.origin, side)), standardBeam(context, add(context.origin, scale(side, -1)))],
      blasts: []
    };
  }
};
