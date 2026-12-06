import type { CrateModule } from "../types.ts";

/** How much slower the holder drives (forward and reverse) and turns. */
export const BALLAST = { drive: 0.6, turn: 0.75 };

/** Ballast: the holder drives and turns slower, the opposite of Turbo. */
export const ballast: CrateModule = {
  id: "ballast",
  name: "Ballast",
  description: `Drive ${Math.round((1 - BALLAST.drive) * 100)}% slower and turn ${Math.round((1 - BALLAST.turn) * 100)}% slower.`,
  effect: "bad",
  lasts: "seconds",
  symbol: "«",
  speed: BALLAST,
  drawForHolder(ctx, holder) {
    // A convict's iron ball on a chain, dragging behind the tank and swaying.
    const { x, y } = holder.position;
    const r = holder.tankRadius;
    const sway = Math.sin(holder.time * 2.2) * 0.35;
    const back = holder.angle + Math.PI + sway;
    const from = { x: x - Math.cos(holder.angle) * r * 0.9, y: y - Math.sin(holder.angle) * r * 0.9 };
    const ball = { x: from.x + Math.cos(back) * r * 1.1, y: from.y + Math.sin(back) * r * 1.1 };
    const links = 4;
    ctx.strokeStyle = "#9aa4ab";
    ctx.lineWidth = 1.5;

    for (let link = 0; link < links; link++) {
      const t = (link + 0.5) / links;
      ctx.beginPath();
      ctx.ellipse(from.x + (ball.x - from.x) * t, from.y + (ball.y - from.y) * t, r * 0.13, r * 0.08,
        back + (link % 2 ? Math.PI / 2 : 0), 0, Math.PI * 2);
      ctx.stroke();
    }

    const size = r * 0.45;
    const shine = ctx.createRadialGradient(ball.x - size * 0.35, ball.y - size * 0.35, size * 0.1, ball.x, ball.y, size);
    shine.addColorStop(0, "#8d969c");
    shine.addColorStop(1, "#2b3136");
    ctx.fillStyle = shine;
    ctx.strokeStyle = "#0e1316";
    ctx.beginPath();
    ctx.arc(ball.x, ball.y, size, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
};
