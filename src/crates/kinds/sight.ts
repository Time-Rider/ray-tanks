import { add, fromAngle, scale } from "../../geometry.ts";
import { traceLaser } from "../../laser.ts";
import type { CrateModule } from "../types.ts";

/** Pixels of dash and gap in the sight ray, in arena units; the dashes march along it. */
const DASH = 7;
const MARCH_SPEED = 30;

/**
 * Sight: a dashed ray shows where the player's beam would go, bounces included, ending on the first tank it would
 * hit (that tank gets a reticle). It only knows what the player sees, so hidden tanks do not stop it. Bots work
 * out their shots without one, so it changes nothing for them.
 */
export const sight: CrateModule = {
  id: "sight",
  name: "Sight",
  description: "A ray shows where your beam will go, bounces included, and marks the tank it would hit. " +
    "Bots do not need it.",
  effect: "good",
  lasts: "seconds",
  symbol: "◎",
  drawForHolder(ctx, holder) {
    const direction = fromAngle(holder.angle);
    // From the muzzle, where the beam leaves the tank.
    const start = add(holder.position, scale(direction, holder.tankRadius * 1.35));
    const trace = traceLaser(holder.position, direction, holder.walls, holder.visibleTargets, holder.id, holder.maxBounces);
    const points = [start, ...trace.points.slice(1)];
    ctx.globalAlpha *= 0.7;
    ctx.strokeStyle = holder.color;
    ctx.fillStyle = holder.color;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([DASH, DASH]);
    ctx.lineDashOffset = -holder.time * MARCH_SPEED;
    ctx.beginPath();
    points.forEach((point, index) => index ? ctx.lineTo(point.x, point.y) : ctx.moveTo(point.x, point.y));
    ctx.stroke();
    ctx.setLineDash([]);

    // A dot where it bounces.
    for (const point of points.slice(1, -1)) {
      ctx.beginPath();
      ctx.arc(point.x, point.y, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }

    const target = holder.visibleTargets.find((item) => item.id === trace.hitId);

    if (target) {
      // A reticle on the tank it would hit.
      const { x, y } = target.position;
      const ring = target.radius * 1.45;
      ctx.globalAlpha /= 0.7;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(x, y, ring, 0, Math.PI * 2);
      ctx.stroke();

      for (const angle of [0, Math.PI / 2, Math.PI, Math.PI * 1.5]) {
        const out = fromAngle(angle);
        ctx.beginPath();
        ctx.moveTo(x + out.x * ring * 0.75, y + out.y * ring * 0.75);
        ctx.lineTo(x + out.x * ring * 1.25, y + out.y * ring * 1.25);
        ctx.stroke();
      }
    }
  }
};
