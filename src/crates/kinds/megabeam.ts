import { standardBeam } from "../../shot.ts";
import { barrel } from "../guns.ts";
import type { CrateModule } from "../types.ts";

/** Half the beam's width, in tank radii: it hits tanks up to this far from its path. */
export const BEAM_WIDTH = 0.6;

/**
 * Megabeam: a wide beam. It bounces off walls like the normal one (along its middle), but hits any tank it
 * touches across its whole width.
 */
export const megabeam: CrateModule = {
  id: "megabeam",
  name: "Megabeam",
  description: "A wide beam: it bounces like the normal one but hits any tank its width touches.",
  effect: "good",
  lasts: "shots",
  symbol: "▬",
  drawGun(ctx, radius) {
    // A big, wide barrel.
    barrel(ctx, -radius * 0.1, 0, radius * 1.6, radius * 0.66);
    barrel(ctx, radius * 1.35, 0, radius * 0.22, radius * 0.78);
  },
  fire(context) {
    const radius = context.tankRadius * BEAM_WIDTH;
    const widened = context.targets.map((target) => ({ ...target, radius: target.radius + radius }));
    return { beams: [standardBeam(context, context.origin, widened, radius)], blasts: [] };
  }
};
