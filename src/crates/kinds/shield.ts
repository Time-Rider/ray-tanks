import type { CrateModule } from "../types.ts";

/**
 * Shield: takes the next shot that reaches its holder, all of it: its beams stop on the shield, without exploding
 * or splitting, and its explosions do no harm. Then the shield is destroyed, flaring for everyone to see; until then
 * only the player sees their own shield.
 */
export const shield: CrateModule = {
  id: "shield",
  name: "Shield",
  description: "Takes the next shot that reaches you, beams and blasts alike, and is destroyed.",
  effect: "good",
  lasts: "seconds",
  symbol: "⬢",
  shield: true,
  drawForHolder(ctx, holder) {
    const { x, y } = holder.position;
    const radius = holder.tankRadius * 1.45;
    const pulse = 0.75 + 0.25 * Math.sin(holder.time * 4);
    const glow = ctx.createRadialGradient(x, y, holder.tankRadius * 0.8, x, y, radius);
    glow.addColorStop(0, "rgba(159, 216, 255, 0)");
    glow.addColorStop(1, `rgba(159, 216, 255, ${0.28 * pulse})`);
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha *= 0.5 + 0.3 * pulse;
    ctx.strokeStyle = "#bfe6ff";
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
};
