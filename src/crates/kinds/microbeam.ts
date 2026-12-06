import { standardBeam } from "../../shot.ts";
import { barrel } from "../guns.ts";
import type { CrateModule } from "../types.ts";

/**
 * How close to a tank's middle the beam must pass to destroy it, in tank radii: 40% narrower than a normal beam
 * (Megabeam's opposite).
 */
export const MICROBEAM = 0.6;

/** Microbeam: a feeble, thin beam that only destroys a tank it passes close to the middle of. */
export const microbeam: CrateModule = {
  id: "microbeam",
  name: "Microbeam",
  description: "A feeble, thin beam: it only destroys a tank it passes close to the middle of.",
  effect: "bad",
  lasts: "shots",
  symbol: "∙",
  drawGun(ctx, radius) {
    // A needle of a barrel.
    barrel(ctx, -radius * 0.1, 0, radius * 1.5, radius * 0.12);
  },
  fire(context) {
    // Mirrors still turn it at their full size.
    const shrunk = context.targets.map((target) => target.deflect ? target : { ...target, radius: target.radius * MICROBEAM });
    return { beams: [{ ...standardBeam(context, context.origin, shrunk), thin: true }], blasts: [] };
  }
};
