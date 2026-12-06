import { randomBetween } from "../../arena.ts";
import { fromAngle } from "../../geometry.ts";
import type { CrateModule } from "../types.ts";

/** How far off its aim each shot goes, in degrees: a random amount in this range, to either side. */
export const JAM_DEGREES = [3, 5] as const;

const radians = (degrees: number) => degrees * Math.PI / 180;

/** Jammed aim: each shot goes off its aim by a few degrees, to a random side. */
export const jammedAim: CrateModule = {
  id: "jammed-aim",
  name: "Jammed aim",
  description: `Each shot goes ${JAM_DEGREES[0]}–${JAM_DEGREES[1]}° off your aim, to a random side.`,
  effect: "bad",
  lasts: "shots",
  symbol: "≈",
  aim(random) {
    const off = radians(randomBetween(random, JAM_DEGREES[0], JAM_DEGREES[1]));
    return random() < 0.5 ? -off : off;
  },
  drawForHolder(ctx, holder) {
    // A short, faint cone where the shots may go (the straight line, where they will not, left dark), wobbling.
    const reach = holder.tankRadius * 4;
    const { x, y } = holder.position;
    const [near, far] = JAM_DEGREES.map(radians);
    const wobble = Math.sin(holder.time * 6) * radians(2.5);
    ctx.fillStyle = holder.color;

    for (const side of [-1, 1]) {
      const from = fromAngle(holder.angle + wobble + side * near);
      const to = fromAngle(holder.angle + wobble + side * far);
      ctx.globalAlpha = 0.14;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + from.x * reach, y + from.y * reach);
      ctx.lineTo(x + to.x * reach, y + to.y * reach);
      ctx.closePath();
      ctx.fill();
    }
  }
};
