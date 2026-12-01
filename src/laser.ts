import {
  add, nearestWall, normalize, rayCircle, reflect, scale, type Segment, type Vector
} from "./geometry.ts";

export interface LaserTarget {
  id: number;
  position: Vector;
  radius: number;
}

export interface LaserTrace {
  points: Vector[];
  hitId: number | null;
  reflections: number;
}

export function traceLaser(
  origin: Vector,
  direction: Vector,
  walls: Segment[],
  targets: LaserTarget[],
  shooterId: number,
  maxBounces: number
): LaserTrace {
  const points = [origin];
  let current = origin;
  let heading = normalize(direction);
  let reflections = 0;

  if (heading.x === 0 && heading.y === 0) {
    return {
      points,
      hitId: null,
      reflections
    };
  }

  for (let impact = 0; impact <= maxBounces; impact++) {
    const wall = nearestWall(current, heading, walls);
    let targetDistance = wall?.distance ?? Infinity;
    let hitId: number | null = null;

    for (const target of targets) {
      if (target.id === shooterId) {
        continue;
      }

      const hit = rayCircle(current, heading, target.position, target.radius);

      if (hit !== null && hit < targetDistance) {
        targetDistance = hit;
        hitId = target.id;
      }
    }

    if (hitId !== null) {
      points.push(add(current, scale(heading, targetDistance)));
      return {
        points,
        hitId,
        reflections
      };
    }

    if (!wall) {
      break;
    }

    points.push(wall.point);

    if (impact === maxBounces) {
      break;
    }

    heading = normalize(reflect(heading, wall.normal));
    // Move just beyond the impact so the same wall cannot immediately be hit again.
    current = add(wall.point, scale(heading, 0.0001));
    reflections++;
  }

  return {
    points,
    hitId: null,
    reflections
  };
}
