import { arenaBoundary, insideConvex, MEDIUM_CORNER_CUTS, type CornerCuts } from "./arena-boundary.ts";
import {
  add, cross, distance, distanceToSegment, dot, edges, normalize, pointInPolygon, scale, subtract, type Segment, type Vector
} from "./geometry.ts";

export type Polygon = Vector[];

/** Editor maps use the default arena size, in arena units. */
export const MAP_WIDTH = 1200;
export const MAP_HEIGHT = 720;
/** Points closer than this to another point of the same polygon are rejected (this also absorbs double clicks). */
export const MIN_POINT_SPACING = 8;
export const MIN_POLYGON_POINTS = 3;
const MIN_POLYGON_AREA = 1;

/**
 * The outer wall of an editor map with the given corner cuts: the same cut-corner shape as a generated arena.
 * Corners are rounded to whole units, so the straight sides lie on whole units and points snapped onto them stay
 * exactly on the wall.
 */
export function mapBoundary(cuts: CornerCuts): Vector[] {
  return arenaBoundary(MAP_WIDTH, MAP_HEIGHT, cuts).map((point) => ({ x: Math.round(point.x), y: Math.round(point.y) }));
}

/** The wall of maps saved before each map had its own corner cuts (medium cuts). */
export const DEFAULT_MAP_BOUNDARY: readonly Vector[] = Object.freeze(mapBoundary(MEDIUM_CORNER_CUTS)
  .map((point) => Object.freeze(point)));

/** True when `point` is inside the map's wall `boundary` or on it. */
export function insideMap(point: Vector, boundary: readonly Vector[]): boolean {
  return insideConvex(point, boundary);
}

function closestPoint(point: Vector, { a, b }: Segment): Vector {
  const side = subtract(b, a);
  const t = Math.max(0, Math.min(1, dot(subtract(point, a), side) / dot(side, side)));
  return add(a, scale(side, t));
}

/** Rounds a point to whole arena units; points beyond the wall snap to the nearest whole-unit point on or inside it. */
export function snapToMap(point: Vector, boundary: readonly Vector[]): Vector {
  const rounded = { x: Math.round(point.x), y: Math.round(point.y) };

  if (insideMap(rounded, boundary)) {
    return rounded;
  }

  const nearest = edges(boundary).map((edge) => closestPoint(point, edge))
    .reduce((best, candidate) => distance(point, candidate) < distance(point, best) ? candidate : best);
  // One of the whole-unit points around a point on the wall is on or inside it, except possibly next to a corner.
  const around = [Math.floor, Math.ceil].flatMap((roundX) => [Math.floor, Math.ceil].map((roundY) =>
    ({ x: roundX(nearest.x), y: roundY(nearest.y) })));
  const inside = around.filter((candidate) => insideMap(candidate, boundary)).sort((a, b) => distance(a, nearest) - distance(b, nearest));

  if (inside.length > 0) {
    return inside[0];
  }

  // Step towards the centre of the map until a whole-unit point is inside.
  const inward = normalize(subtract({ x: MAP_WIDTH / 2, y: MAP_HEIGHT / 2 }, nearest));
  let step = nearest;

  do {
    step = add(step, inward);
  } while (!insideMap({ x: Math.round(step.x), y: Math.round(step.y) }, boundary));

  return { x: Math.round(step.x), y: Math.round(step.y) };
}

export function polygonArea(polygon: readonly Vector[]): number {
  let twice = 0;

  for (const [index, point] of polygon.entries()) {
    twice += cross(point, polygon[(index + 1) % polygon.length]);
  }

  return Math.abs(twice) / 2;
}

function onSegment(a: Vector, b: Vector, point: Vector): boolean {
  return Math.min(a.x, b.x) <= point.x && point.x <= Math.max(a.x, b.x) &&
    Math.min(a.y, b.y) <= point.y && point.y <= Math.max(a.y, b.y);
}

/** True when the closed segments ab and cd share any point (crossing, touching, or overlapping). */
export function segmentsIntersect(a: Vector, b: Vector, c: Vector, d: Vector): boolean {
  const d1 = cross(subtract(b, a), subtract(c, a));
  const d2 = cross(subtract(b, a), subtract(d, a));
  const d3 = cross(subtract(d, c), subtract(a, c));
  const d4 = cross(subtract(d, c), subtract(b, c));

  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) {
    return true;
  }

  return (d1 === 0 && onSegment(a, b, c)) || (d2 === 0 && onSegment(a, b, d)) ||
    (d3 === 0 && onSegment(c, d, a)) || (d4 === 0 && onSegment(c, d, b));
}

/** Edges sharing the vertex `shared` only conflict if they fold back over each other. */
function foldsBack(shared: Vector, a: Vector, b: Vector): boolean {
  const first = subtract(a, shared);
  const second = subtract(b, shared);
  return cross(first, second) === 0 && dot(first, second) > 0;
}

/** True when `point` is inside `polygon` or on its boundary. */
export function pointTouchesPolygon(point: Vector, polygon: readonly Vector[]): boolean {
  return pointInPolygon(point, polygon) ||
    edges(polygon).some(({ a, b }) => segmentsIntersect(point, point, a, b));
}

/** True when segment ab shares any point with an edge of one of `polygons`. */
function segmentTouchesPolygons(a: Vector, b: Vector, polygons: readonly Polygon[]): boolean {
  return polygons.some((polygon) => edges(polygon).some((edge) => segmentsIntersect(a, b, edge.a, edge.b)));
}

/**
 * Returns why `next` cannot extend the open polyline `points`, or null if it can.
 * `others` are the map's existing polygons, which the new polygon may not overlap or touch.
 */
export function nextPointProblem(
  points: readonly Vector[], next: Vector, others: readonly Polygon[] = [], boundary: readonly Vector[] = DEFAULT_MAP_BOUNDARY
): string | null {
  if (!insideMap(next, boundary)) {
    return "Points must be inside the arena wall.";
  }

  const closest = points.findIndex((point) => distance(point, next) < MIN_POINT_SPACING);

  if (closest === 0 && points.length >= MIN_POLYGON_POINTS) {
    return "That is the first point. Click it or right-click to close the polygon.";
  }

  if (closest >= 0) {
    return "Too close to an existing point of this polygon.";
  }

  if (others.some((polygon) => pointTouchesPolygon(next, polygon))) {
    return "Points cannot be placed inside or on another polygon.";
  }

  const last = points.at(-1);

  if (!last) {
    return null;
  }

  const previous = points.at(-2);

  if (previous && foldsBack(last, previous, next)) {
    return "The new edge would double back over the previous one.";
  }

  for (let index = 0; index < points.length - 2; index++) {
    if (segmentsIntersect(points[index], points[index + 1], last, next)) {
      return "Edges of a polygon cannot cross or touch each other.";
    }
  }

  // Both endpoints are outside every other polygon, so an edge that meets no other edge cannot enter one.
  // Both are also inside the wall, which is convex, so the edge cannot leave the map.
  if (segmentTouchesPolygons(last, next, others)) {
    return "The new edge would cross or touch another polygon.";
  }

  return null;
}

/**
 * Returns why the open polyline `points` cannot be closed into a polygon, or null if it can.
 * Points and edges already placed are assumed to have passed `nextPointProblem` with the same `others`.
 */
export function closeProblem(
  points: readonly Vector[], others: readonly Polygon[] = [], boundary: readonly Vector[] = DEFAULT_MAP_BOUNDARY
): string | null {
  if (points.length < MIN_POLYGON_POINTS) {
    return `A polygon needs at least ${MIN_POLYGON_POINTS} points.`;
  }

  // Points were inside the wall when placed, but the wall may have changed since.
  if (!points.every((point) => insideMap(point, boundary))) {
    return "Part of this polygon is outside the arena wall. Esc cancels it.";
  }

  const first = points[0];
  const last = points[points.length - 1];

  if (foldsBack(last, points[points.length - 2], first) || foldsBack(first, points[1], last)) {
    return "The closing edge would double back over another edge.";
  }

  for (let index = 1; index < points.length - 2; index++) {
    if (segmentsIntersect(points[index], points[index + 1], last, first)) {
      return "The closing edge would cross another edge. Add more points first.";
    }
  }

  if (polygonArea(points) < MIN_POLYGON_AREA) {
    return "The polygon has no area.";
  }

  if (segmentTouchesPolygons(last, first, others)) {
    return "The closing edge would cross or touch another polygon.";
  }

  // No edges meet, so another polygon is either entirely inside the new one or entirely outside it.
  if (others.some((polygon) => pointInPolygon(polygon[0], points))) {
    return "The polygon would enclose another polygon.";
  }

  return null;
}

/** Index of the topmost (last drawn) polygon at `point`, or -1. `tolerance` also accepts points near an edge. */
export function polygonAt(polygons: readonly Polygon[], point: Vector, tolerance = 0): number {
  for (let index = polygons.length - 1; index >= 0; index--) {
    const polygon = polygons[index];

    if (pointInPolygon(point, polygon) || edges(polygon).some((edge) => distanceToSegment(point, edge) <= tolerance)) {
      return index;
    }
  }

  return -1;
}
