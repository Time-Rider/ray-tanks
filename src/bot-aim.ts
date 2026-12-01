import {
  dot, normalize, raySegment, scale, subtract, type Segment, type Vector
} from "./geometry.ts";
import { traceLaser, type LaserTarget } from "./laser.ts";

export interface BotShot {
  direction: Vector;
  targetId: number;
  reflections: number;
}

export function findBotShot(
  origin: Vector,
  shooterId: number,
  targets: LaserTarget[],
  walls: Segment[],
  maxBounces: number
): BotShot | null {
  const opponents = targets.filter((target) => target.id !== shooterId);

  for (const target of opponents) {
    const direction = normalize(subtract(target.position, origin));
    const trace = traceLaser(origin, direction, walls, targets, shooterId, 0);

    if (trace.hitId === target.id) {
      return {
        direction,
        targetId: target.id,
        reflections: 0
      };
    }
  }

  if (maxBounces < 1) {
    return null;
  }

  for (const target of opponents) {
    for (const wall of walls) {
      const side = subtract(wall.b, wall.a);
      const normal = normalize({
        x: -side.y,
        y: side.x
      });

      if (normal.x === 0 && normal.y === 0) {
        continue;
      }

      const offset = dot(subtract(target.position, wall.a), normal);

      if (dot(subtract(origin, wall.a), normal) * offset <= 0) {
        continue;
      }

      const mirrored = subtract(target.position, scale(normal, 2 * offset));
      const direction = normalize(subtract(mirrored, origin));

      if (!raySegment(origin, direction, wall)) {
        continue;
      }

      const trace = traceLaser(origin, direction, walls, targets, shooterId, 1);

      if (trace.hitId === target.id && trace.reflections === 1) {
        return {
          direction,
          targetId: target.id,
          reflections: 1
        };
      }
    }
  }

  return null;
}
