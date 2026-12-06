import type { CrateModule } from "../types.ts";

/** How many phantom enemies the holder sees. */
export const MIRAGE_PHANTOMS = 2;

/**
 * Mirage: the holder sees phantom enemies that are not there, copies of real opponents that drive about but never
 * fire. A bot holding it aims and fires at them like at any enemy. A phantom vanishes when a beam or an explosion
 * passes through it, when a tank runs into it, or when the Mirage ends. Nobody else sees the holder's phantoms.
 */
export const mirage: CrateModule = {
  id: "mirage",
  name: "Mirage",
  description: "You see phantom enemies. They vanish when a beam passes through them or a tank runs into them.",
  effect: "bad",
  lasts: "seconds",
  symbol: "◈",
  mirage: { phantoms: MIRAGE_PHANTOMS },
  drawForHolder(ctx, holder) {
    // Cartoon "seeing stars": little stars circling the tank.
    const { x, y } = holder.position;
    const r = holder.tankRadius;
    ctx.fillStyle = "#ffe27a";
    ctx.shadowColor = "#ffe27a";
    ctx.shadowBlur = 6;

    for (let star = 0; star < 3; star++) {
      const angle = holder.time * 2.4 + star * Math.PI * 2 / 3;
      const cx = x + Math.cos(angle) * r * 1.35;
      const cy = y + Math.sin(angle) * r * 0.6 - r * 0.35;
      const size = r * 0.2;
      ctx.beginPath();

      for (let point = 0; point < 8; point++) {
        const reach = point % 2 ? size * 0.4 : size;
        const turn = point * Math.PI / 4 + holder.time * 3;
        ctx.lineTo(cx + Math.cos(turn) * reach, cy + Math.sin(turn) * reach);
      }

      ctx.closePath();
      ctx.fill();
    }
  }
};
