import type { CrateModule } from "../types.ts";

/**
 * Mirror hull: beams bounce off the holder as off a round wall, without using up a reflection, and the bounced
 * beam belongs to the holder: it can destroy the tank that fired it, and the holder scores.
 */
export const mirrorHull: CrateModule = {
  id: "mirror-hull",
  name: "Mirror hull",
  description: "Beams bounce off your tank, and a bounced beam is yours: it can destroy the tank that fired it.",
  effect: "good",
  lasts: "seconds",
  symbol: "◐",
  mirror: true,
  drawForHolder(ctx, holder) {
    // A silvery rim with a glint running round it.
    const { x, y } = holder.position;
    const radius = holder.tankRadius * 1.2;
    const glint = holder.time * 2.5;
    ctx.strokeStyle = "rgba(226, 236, 240, 0.45)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = "#ffffff";
    ctx.shadowColor = "#ffffff";
    ctx.shadowBlur = 8;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(x, y, radius, glint, glint + 0.7);
    ctx.stroke();
  }
};
