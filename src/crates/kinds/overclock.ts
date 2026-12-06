import { normalBarrel } from "../guns.ts";
import type { CrateModule } from "../types.ts";

/** How many times faster the holder reloads. */
export const OVERCLOCK = 1.7;

/** Overclock: the holder's gun reloads faster. */
export const overclock: CrateModule = {
  id: "overclock",
  name: "Overclock",
  description: `Your gun reloads ${OVERCLOCK} times as fast.`,
  effect: "good",
  lasts: "seconds",
  symbol: "↻",
  reload: 1 / OVERCLOCK,
  drawGun(ctx, radius, time) {
    // Charge rings racing along the barrel.
    normalBarrel(ctx, radius);
    ctx.fillStyle = "#6df4dc";
    ctx.shadowColor = "#6df4dc";
    ctx.shadowBlur = 6;

    for (let ring = 0; ring < 3; ring++) {
      const along = (time * 2.5 + ring / 3) % 1;
      ctx.globalAlpha = 0.4 + 0.6 * along;
      ctx.fillRect(radius * (0.1 + along * 1.2), -radius * 0.25, radius * 0.08, radius * 0.5);
    }
  }
};
