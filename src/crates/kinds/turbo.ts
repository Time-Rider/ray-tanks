import { fromAngle } from "../../geometry.ts";
import type { CrateModule } from "../types.ts";

/** How much faster the holder drives (forward and reverse) and turns. */
export const TURBO = { drive: 1.5, turn: 1.3 };

/** Turbo: the holder drives and turns faster. */
export const turbo: CrateModule = {
  id: "turbo",
  name: "Turbo",
  description: `Drive ${Math.round((TURBO.drive - 1) * 100)}% faster and turn ${Math.round((TURBO.turn - 1) * 100)}% faster.`,
  effect: "good",
  lasts: "seconds",
  symbol: "»",
  speed: TURBO,
  drawForHolder(ctx, holder) {
    // Exhaust streaks behind the tank, flickering.
    const back = fromAngle(holder.angle + Math.PI);
    const side = fromAngle(holder.angle + Math.PI / 2);
    ctx.strokeStyle = holder.color;
    ctx.lineCap = "round";
    ctx.lineWidth = 2;

    for (const offset of [-0.45, 0, 0.45]) {
      const flicker = 0.6 + 0.4 * Math.sin(holder.time * 30 + offset * 7);
      const from = holder.tankRadius * 1.05;
      const to = from + holder.tankRadius * 0.8 * flicker;
      const sx = holder.position.x + side.x * offset * holder.tankRadius;
      const sy = holder.position.y + side.y * offset * holder.tankRadius;
      ctx.globalAlpha = 0.55 * flicker;
      ctx.beginPath();
      ctx.moveTo(sx + back.x * from, sy + back.y * from);
      ctx.lineTo(sx + back.x * to, sy + back.y * to);
      ctx.stroke();
    }
  }
};
