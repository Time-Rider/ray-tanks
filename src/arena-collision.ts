import type { Arena } from "./arena.ts";
import {
  circleInsidePolygon, circleTouchesPolygon, cross, distanceToSegment, edges, pointInPolygon, subtract,
  type Segment, type Vector
} from "./geometry.ts";

// Broad-phase checks skip exact distance tests for geometry that is clearly out of
// range. The margin keeps them conservative, so results match the exact tests.
const BROAD_PHASE_MARGIN = 1e-6;

function pointFarFromPolygon(position: Vector, range: number, polygon: Vector[]): boolean {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const point of polygon) {
    minX = Math.min(minX, point.x);
    minY = Math.min(minY, point.y);
    maxX = Math.max(maxX, point.x);
    maxY = Math.max(maxY, point.y);
  }

  const margin = range + BROAD_PHASE_MARGIN;
  return position.x < minX - margin || position.x > maxX + margin ||
    position.y < minY - margin || position.y > maxY + margin;
}

export function segmentsFarApart(first: Segment, second: Segment, range: number): boolean {
  const margin = range + BROAD_PHASE_MARGIN;
  return Math.min(first.a.x, first.b.x) > Math.max(second.a.x, second.b.x) + margin ||
    Math.min(second.a.x, second.b.x) > Math.max(first.a.x, first.b.x) + margin ||
    Math.min(first.a.y, first.b.y) > Math.max(second.a.y, second.b.y) + margin ||
    Math.min(second.a.y, second.b.y) > Math.max(first.a.y, first.b.y) + margin;
}

export function isFree(arena: Arena, position: Vector, radius: number): boolean {
  return circleInsidePolygon(position, radius, arena.boundary) &&
    arena.obstacles.every((obstacle) =>
      pointFarFromPolygon(position, radius, obstacle) || !circleTouchesPolygon(position, radius, obstacle));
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

/**
 * The smallest distance between two simple polygons, or 0 if they overlap or one
 * contains the other. Edge-to-edge distances also catch crossings where no vertex
 * lies inside the other polygon, such as two bars forming a plus sign.
 */
export function polygonDistance(first: Vector[], second: Vector[]): number {
  if (pointInPolygon(first[0], second) || pointInPolygon(second[0], first)) {
    return 0;
  }

  let nearest = Infinity;

  for (const a of edges(first)) {
    for (const b of edges(second)) {
      nearest = Math.min(nearest, segmentDistance(a, b));
    }
  }

  return nearest;
}

export function pathClearsWalls(arena: Arena, start: Vector, end: Vector, radius: number): boolean {
  const path = {
    a: start,
    b: end
  };
  return arena.walls.every((wall) =>
    segmentsFarApart(path, wall, radius) || segmentDistance(path, wall) >= radius - 1e-7);
}

export function isPathClear(arena: Arena, start: Vector, end: Vector, radius: number): boolean {
  return isFree(arena, start, radius) && isFree(arena, end, radius) &&
    pathClearsWalls(arena, start, end, radius);
}
