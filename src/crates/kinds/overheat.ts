import { barrel } from "../guns.ts";
import type { CrateModule } from "../types.ts";

/** How many times longer the holder's gun takes to reload. */
export const OVERHEAT = 1.7;

/** Overheat: the holder's gun reloads slower. */
export const overheat: CrateModule = {
  id: "overheat",
  name: "Overheat",
  description: `Your gun takes ${OVERHEAT} times as long to reload.`,
  effect: "bad",
  lasts: "seconds",
  symbol: "☼",
  reload: OVERHEAT,
  drawGun(ctx, radius, time) {
    // A barrel glowing hot toward the muzzle, puffing smoke.
    const heat = ctx.createLinearGradient(0, 0, radius * 1.35, 0);
    heat.addColorStop(0, "#e8fffc");
    heat.addColorStop(0.55, "#ffb27a");
    heat.addColorStop(1, "#ff4a2a");
    barrel(ctx, -radius * 0.1, 0, radius * 1.45, radius * 0.38, heat);

    for (let puff = 0; puff < 3; puff++) {
      const age = (time * 0.9 + puff / 3) % 1;
      ctx.globalAlpha = 0.45 * (1 - age);
      ctx.fillStyle = "#9aa7ad";
      ctx.beginPath();
      ctx.arc(radius * (1.5 + age * 0.9), -radius * age * 0.35, radius * (0.1 + age * 0.22), 0, Math.PI * 2);
      ctx.fill();
    }
  }
};
