import {
  add, dot, nearestWall, normalize, rayCircle, reflect, scale, subtract, type Segment, type Vector
} from "./geometry.ts";

export interface LaserTarget {
  id: number;
  position: Vector;
  radius: number;
  /**
   * A "mirror": beams bounce off it (as off a round wall) instead of stopping, and then belong to it: they can hit
   * the tank that fired them, but not the mirror.
   */
  deflect?: "mirror";
  /** Shielded: a beam stops on it as on any tank, but the shield takes the hit (see the Shield crate). */
  shield?: boolean;
}

/** A tank that turned a beam aside, where, and how. */
export interface LaserDeflection {
  id: number;
  kind: "mirror";
  point: Vector;
}

/** A stretch of a beam's path with one owner: the shooter, or the last mirror that turned the beam. */
export interface LaserLeg {
  /** Index in `points` where the stretch starts. */
  start: number;
  ownerId: number;
}

/** A wall bounce that went off its proper angle: where, the direction it should have taken, and the one it took. */
export interface LaserBend {
  point: Vector;
  ideal: Vector;
  actual: Vector;
}

/**
 * Changes a wall bounce: given the proper outgoing direction and the wall's normal on the side the beam leaves
 * from, returns the direction the beam takes instead.
 */
export type BounceRule = (reflected: Vector, normal: Vector) => Vector;

export interface LaserTrace {
  points: Vector[];
  hitId: number | null;
  reflections: number;
  /** Who the beam belongs to where it ends; the tank hit, if any, is credited to it. */
  ownerId: number;
  /** The beam's stretches, in order; more than one only after mirrors. */
  legs: LaserLeg[];
  /** Wall bounces a bounce rule changed, in order. */
  bends: LaserBend[];
  /** Tanks that turned the beam aside (mirrors), in order. */
  deflections: LaserDeflection[];
}

/** Bounces off mirrors in one beam, at most; then the next mirror it meets absorbs it. Stops endless ping-pong. */
export const MAX_MIRROR_TURNS = 8;

export function traceLaser(
  origin: Vector,
  direction: Vector,
  walls: Segment[],
  targets: LaserTarget[],
  shooterId: number,
  maxBounces: number,
  bounce?: BounceRule
): LaserTrace {
  const points = [origin];
  const legs: LaserLeg[] = [{ start: 0, ownerId: shooterId }];
  const bends: LaserBend[] = [];
  const deflections: LaserDeflection[] = [];
  let current = origin;
  let heading = normalize(direction);
  let reflections = 0;
  let ownerId = shooterId;
  let mirrorTurns = 0;

  if (heading.x === 0 && heading.y === 0) {
    return { points, hitId: null, reflections, ownerId, legs, bends, deflections };
  }

  for (let impact = 0; impact <= maxBounces;) {
    const wall = nearestWall(current, heading, walls);
    let targetDistance = wall?.distance ?? Infinity;
    let hit: LaserTarget | null = null;

    for (const target of targets) {
      // A beam never hits its owner.
      if (target.id === ownerId) {
        continue;
      }

      const along = rayCircle(current, heading, target.position, target.radius);

      if (along !== null && along < targetDistance) {
        targetDistance = along;
        hit = target;
      }
    }

    if (hit?.deflect) {
      const point = add(current, scale(heading, targetDistance));
      points.push(point);

      if (mirrorTurns >= MAX_MIRROR_TURNS) {
        return { points, hitId: null, reflections, ownerId, legs, bends, deflections };
      }

      // Turned by the normal rule (no bounce rule bends it), and not counted as a wall reflection; the beam is the
      // mirror's now.
      mirrorTurns++;
      deflections.push({ id: hit.id, kind: hit.deflect, point });
      heading = normalize(reflect(heading, normalize(subtract(point, hit.position))));
      current = add(point, scale(heading, 0.0001));
      ownerId = hit.id;
      legs.push({ start: points.length - 1, ownerId });
      continue;
    }

    if (hit) {
      points.push(add(current, scale(heading, targetDistance)));
      return { points, hitId: hit.id, reflections, ownerId, legs, bends, deflections };
    }

    if (!wall) {
      break;
    }

    points.push(wall.point);

    if (impact === maxBounces) {
      break;
    }

    heading = normalize(reflect(heading, wall.normal));

    if (bounce) {
      // The normal on the side the beam leaves from.
      const side = dot(heading, wall.normal) >= 0 ? wall.normal : scale(wall.normal, -1);
      const ideal = heading;
      heading = normalize(bounce(ideal, normalize(side)));
      bends.push({ point: wall.point, ideal, actual: heading });
    }

    // Move just beyond the impact so the same wall cannot immediately be hit again.
    current = add(wall.point, scale(heading, 0.0001));
    reflections++;
    impact++;
  }

  return { points, hitId: null, reflections, ownerId, legs, bends, deflections };
}
