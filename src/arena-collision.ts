import type { Arena } from "./arena.ts";
import {
  circleInsidePolygon, circleTouchesPolygon, cross, distanceToSegment, subtract,
  type Segment, type Vector
} from "./geometry.ts";

export function isFree(arena: Arena, position: Vector, radius: number): boolean {
  return circleInsidePolygon(position, radius, arena.boundary) &&
    arena.obstacles.every((obstacle) => !circleTouchesPolygon(position, radius, obstacle));
}

function segmentsIntersect(first: Segment, second: Segment): boolean {
  const firstSide = subtract(first.b, first.a);
  const secondSide = subtract(second.b, second.a);
  const denominator = cross(firstSide, secondSide);
  const offset = subtract(second.a, first.a);

  if (Math.abs(denominator) < 1e-9) {
    if (Math.abs(cross(offset, firstSide)) > 1e-9) {
      return false;
    }

    return distanceToSegment(first.a, second) < 1e-9 ||
      distanceToSegment(first.b, second) < 1e-9 ||
      distanceToSegment(second.a, first) < 1e-9 ||
      distanceToSegment(second.b, first) < 1e-9;
  }

  const alongFirst = cross(offset, secondSide) / denominator;
  const alongSecond = cross(offset, firstSide) / denominator;
  return alongFirst >= 0 && alongFirst <= 1 && alongSecond >= 0 && alongSecond <= 1;
}

function segmentDistance(first: Segment, second: Segment): number {
  if (segmentsIntersect(first, second)) {
    return 0;
  }

  return Math.min(
    distanceToSegment(first.a, second),
    distanceToSegment(first.b, second),
    distanceToSegment(second.a, first),
    distanceToSegment(second.b, first)
  );
}

export function pathClearsWalls(arena: Arena, start: Vector, end: Vector, radius: number): boolean {
  const path = {
    a: start,
    b: end
  };
  return arena.walls.every((wall) => segmentDistance(path, wall) >= radius - 1e-7);
}

export function isPathClear(arena: Arena, start: Vector, end: Vector, radius: number): boolean {
  return isFree(arena, start, radius) && isFree(arena, end, radius) &&
    pathClearsWalls(arena, start, end, radius);
}
