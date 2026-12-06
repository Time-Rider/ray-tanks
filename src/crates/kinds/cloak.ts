import type { CrateModule } from "../types.ts";

/**
 * Cloak: others cannot see the holder, neither the player's screen nor bots. It shows again, for the Fog of War
 * beam reveal time, when it fires, when a beam passes close by (as beams clear the fog), when it bumps into another
 * tank, and when it is destroyed. The player sees their own cloaked tank as a ghost.
 */
export const cloak: CrateModule = {
  id: "cloak",
  name: "Cloak",
  description: "Nobody sees you, bots included, until you fire, a beam passes close, you bump a tank, or you " +
    "are destroyed.",
  effect: "good",
  lasts: "seconds",
  symbol: "◌",
  cloak: true,
  drawForHolder(ctx, holder) {
    // A faint dotted outline, so the ghost is easy to find.
    ctx.strokeStyle = holder.color;
    ctx.globalAlpha *= 0.5;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([2, 4]);
    ctx.lineDashOffset = holder.time * 8;
    ctx.beginPath();
    ctx.arc(holder.position.x, holder.position.y, holder.tankRadius * 1.3, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }
};
