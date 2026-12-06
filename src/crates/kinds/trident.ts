import { randomBetween } from "../../arena.ts";
import { add, distance, dot, fromAngle, nearestWall, normalize, reflect, scale, subtract } from "../../geometry.ts";
import { traceLaser } from "../../laser.ts";
import { beamFrom } from "../../shot.ts";
import { barrel, BARREL } from "../guns.ts";
import type { CrateModule } from "../types.ts";
import { SKEW_DEGREES } from "./skew.ts";

/**
 * Degrees between the middle beam and each side beam: a random angle in this range for each shot, the same on
 * both sides. The same range as Skew's bent bounces.
 */
export const TRIDENT_SPREAD = SKEW_DEGREES;
/** Side beams less than this far (as a sine) from running along the surface they split from are dropped. */
const MIN_SURFACE_SINE = 0.05;

/**
 * Trident: the beam splits in three where it first strikes, a wall or a tank (which it destroys). Mirrors turn it
 * aside without splitting it, and a shield stops it dead. The middle beam bounces on, as off a
 * wall, with the bounces left (so it is never worse than the normal laser); the side beams, turned to each side,
 * stop at whatever they strike next.
 */
export const trident: CrateModule = {
  id: "trident",
  name: "Trident",
  description: "Where your beam first strikes, it splits in three: the middle beam bounces on, the side beams stop at the next wall.",
  effect: "good",
  lasts: "shots",
  symbol: "Ψ",
  drawGun(ctx, radius) {
    // A shaft ending in a three-pronged fork.
    barrel(ctx, -radius * 0.1, 0, radius * 1.1, radius * 0.2);
    barrel(ctx, radius * 0.95, 0, radius * 0.12, radius * 0.86);
    ctx.fillStyle = BARREL;

    for (const [y, length] of [[-radius * 0.37, radius * 0.42], [0, radius * 0.58], [radius * 0.37, radius * 0.42]]) {
      const from = radius * 1.05;
      barrel(ctx, from, y, length, radius * 0.1);
      // A barbed point.
      ctx.beginPath();
      ctx.moveTo(from + length + radius * 0.16, y);
      ctx.lineTo(from + length - radius * 0.02, y - radius * 0.11);
      ctx.lineTo(from + length - radius * 0.02, y + radius * 0.11);
      ctx.closePath();
      ctx.fill();
    }
  },
  fire(context) {
    const first = traceLaser(context.origin, context.direction, context.walls, context.targets, context.shooterId, 0,
      context.bounce);
    const { points } = first;
    const main = beamFrom(first);

    // A shield stops it dead.
    if (points.length < 2 || context.targets.some((target) => target.id === first.hitId && target.shield)) {
      return { beams: [main], blasts: [] };
    }

    const split = points[points.length - 1];
    const heading = normalize(subtract(split, points[points.length - 2]));
    let targets = context.targets;
    let normal;

    if (first.hitId !== null) {
      // Off the tank it destroys, as off a round wall; the split beams fly on without it.
      const tank = context.targets.find((target) => target.id === first.hitId);

      if (!tank || distance(split, tank.position) === 0) {
        return { beams: [main], blasts: [] };
      }

      normal = normalize(subtract(split, tank.position));
      targets = context.targets.filter((target) => target.id !== first.hitId);
    } else {
      const wall = nearestWall(add(split, scale(heading, -0.5)), heading, context.walls);

      if (!wall) {
        return { beams: [main], blasts: [] };
      }

      // The wall's normal on the side the beam comes from.
      normal = dot(heading, wall.normal) > 0 ? scale(wall.normal, -1) : wall.normal;
    }

    const bounced = normalize(reflect(heading, normal));
    const spread = randomBetween(context.random, TRIDENT_SPREAD[0], TRIDENT_SPREAD[1]) * Math.PI / 180;
    const beams = [main];

    for (const side of [-1, 0, 1]) {
      const direction = fromAngle(Math.atan2(bounced.y, bounced.x) + side * spread);

      if (side !== 0 && dot(direction, normal) <= MIN_SURFACE_SINE) {
        continue; // A glancing split would send this side beam along or into the surface.
      }

      beams.push(beamFrom(traceLaser(add(split, scale(direction, 0.01)), direction, context.walls, targets,
        first.ownerId, side === 0 ? Math.max(0, context.maxBounces - 1) : 0, context.bounce)));
    }

    return { beams, blasts: [] };
  }
};
