import { distance, nearestWall, normalize, scale, subtract, add, type Vector } from "../../geometry.ts";
import { traceLaser } from "../../laser.ts";
import { beamFrom, type ShotBlast, type ShotContext } from "../../shot.ts";
import { normalBarrel } from "../guns.ts";
import type { CrateModule } from "../types.ts";

/** Explosions' radii, in tank radii: at each bounce, and the big one where the beam ends. */
export const BOUNCE_BLAST_SIZE = 1.5;
export const FINAL_BLAST_SIZE = 2;
/** Seconds the explosions show: the bounces' are brief, the last one lingers. */
export const BOUNCE_BLAST_SECONDS = 0.35;
export const FINAL_BLAST_SECONDS = 0.6;
/** The explosion is seen from this far back along the beam, so the wall it hit does not hide what is in front. */
const EYE_OFFSET = 0.5;

/** Whether nothing solid lies on the straight line from `from` to `to`. */
function clearLine(from: Vector, to: Vector, walls: ShotContext["walls"]): boolean {
  const gap = distance(from, to);

  if (gap < 1e-9) {
    return true;
  }

  const wall = nearestWall(from, normalize(subtract(to, from)), walls);
  return !wall || wall.distance >= gap;
}

/**
 * An explosion of `size` tank radii where a beam struck (`end`, reached from `previous`): it destroys every tank it
 * touches, except the beam's owner (the shooter, or the mirror that last turned the beam), who is credited. Walls
 * shelter tanks: a tank counts only if the line from the explosion to its center is clear.
 */
export function blastAt(
  end: Vector, previous: Vector, context: ShotContext, ownerId = context.shooterId, size = FINAL_BLAST_SIZE
): ShotBlast {
  const radius = context.tankRadius * size;
  const back = distance(previous, end) > 0 ? normalize(subtract(previous, end)) : { x: 0, y: 0 };
  const eye = add(end, scale(back, EYE_OFFSET));
  const hits = context.targets
    .filter((target) => target.id !== ownerId &&
      distance(end, target.position) <= radius + target.radius && clearLine(eye, target.position, context.walls))
    .map((target) => ({ id: target.id, by: ownerId }));
  return { position: end, radius, hits };
}

/**
 * Firecracker: the beam explodes at every wall it bounces off, and with a bigger blast where it ends (on a tank or the
 * last wall), destroying every tank caught in them. Mirrors turn it without setting it off; a shield stops it dead. The explosions never
 * harm the beam's owner, and are credited to it.
 */
export const firecracker: CrateModule = {
  id: "firecracker",
  name: "Firecracker",
  description: "The beam explodes at every bounce and, biggest, where it ends. Walls shelter tanks, and you are safe.",
  effect: "good",
  lasts: "shots",
  symbol: "✹",
  drawGun(ctx, radius, time) {
    // A firecracker's stripes, and a spark fizzing at the muzzle.
    normalBarrel(ctx, radius);
    ctx.fillStyle = "#ff5a36";

    for (const x of [0.45, 0.85]) {
      ctx.fillRect(radius * x, -radius * 0.19, radius * 0.14, radius * 0.38);
    }

    const flicker = 0.6 + 0.4 * Math.abs(Math.sin(time * 23));
    const spark = radius * (0.16 + 0.12 * flicker);
    const tip = radius * 1.45;
    ctx.fillStyle = "#ffd166";
    ctx.shadowColor = "#ff9a3d";
    ctx.shadowBlur = 10;
    ctx.beginPath();

    for (let point = 0; point < 10; point++) {
      const angle = point * Math.PI / 5 + time * 6;
      const reach = point % 2 ? spark * 0.4 : spark;
      ctx.lineTo(tip + Math.cos(angle) * reach, Math.sin(angle) * reach);
    }

    ctx.closePath();
    ctx.fill();
  },
  fire(context) {
    const trace = traceLaser(context.origin, context.direction, context.walls, context.targets, context.shooterId,
      context.maxBounces, context.bounce);
    const { points, legs } = trace;
    // Mirrors turn the beam aside without setting it off, and a shield stops it dead.
    const deflected = new Set(trace.deflections.map((deflection) => deflection.point));
    const shielded = context.targets.some((target) => target.id === trace.hitId && target.shield);
    const blasts: ShotBlast[] = [];

    for (let index = 1; index < points.length; index++) {
      if (deflected.has(points[index]) || (shielded && index === points.length - 1)) {
        continue;
      }

      const last = index === points.length - 1;
      // The beam's owner where it struck: that of the stretch arriving here.
      const owner = legs.filter((leg) => leg.start < index).at(-1)?.ownerId ?? context.shooterId;
      blasts.push({
        ...blastAt(points[index], points[index - 1], context, owner, last ? FINAL_BLAST_SIZE : BOUNCE_BLAST_SIZE),
        seconds: last ? FINAL_BLAST_SECONDS : BOUNCE_BLAST_SECONDS
      });
    }

    return { beams: [beamFrom(trace)], blasts };
  }
};
