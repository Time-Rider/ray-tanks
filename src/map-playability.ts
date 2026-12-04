import { insideConvex } from "./arena-boundary.ts";
import { pointInPolygon, type Vector } from "./geometry.ts";
import { DEFAULT_MAP_BOUNDARY, MAP_HEIGHT, MAP_WIDTH, type Polygon } from "./map-polygons.ts";

/**
 * Where tanks can be, grouped into areas that tanks can travel between. A playable map has exactly one area.
 */
export interface PlayabilityReport {
  /** Number of sampled tank positions in each area, largest first. */
  areaSizes: number[];
  /** Tank-centre positions in every area except the largest: the places that are cut off. */
  cutOff: Vector[][];
  /** Tank-centre positions in the largest area as x, y pairs (compact, since it can hold tens of thousands). */
  mainArea: Float64Array;
  /** Distance between sampled positions, in map units. */
  spacing: number;
  radius: number;
  /**
   * Indices of polygons that reach outside the wall. The editor cannot draw these, but maps saved before the wall
   * had cut corners can contain them.
   */
  outside: number[];
}

interface Bucket {
  /** Flattened wall segments: ax, ay, bx, by for each. */
  edges: number[];
  /** Flattened polygon corners: x, y for each. */
  vertices: number[];
  polygons: Polygon[];
}

/** Squared distance from (px, py) to the segment (ax, ay)-(bx, by); plain numbers keep the hot loops fast. */
function segmentDistanceSquared(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSquared = dx * dx + dy * dy;
  const t = lengthSquared > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lengthSquared)) : 0;
  const x = ax + t * dx - px;
  const y = ay + t * dy - py;
  return x * x + y * y;
}

const BUCKET_SIZE = 40;

/** Default sample spacing: fine enough that corridors only ~2 spacings wider than a tank are recognised. */
export function defaultSpacing(radius: number): number {
  return Math.max(2, Math.min(5, radius / 3));
}

/**
 * Finds where a tank of `radius` can be and which of those places connect, on a grid of `spacing`.
 * The convex `boundary` (the map's wall) is solid, like the polygons. Neighbouring positions connect only if a tank
 * can slide between them without touching a wall, so reported connections are real; corridors narrower than about
 * 2 × radius + 2 × spacing may be reported as blocked.
 */
export function analyzePlayability(
  polygons: readonly Polygon[],
  radius: number,
  spacing = defaultSpacing(radius),
  boundary: readonly Vector[] = DEFAULT_MAP_BOUNDARY
): PlayabilityReport {
  const width = MAP_WIDTH;
  const height = MAP_HEIGHT;
  // Only walls within this distance of a bucket can block a position or step inside it.
  const reach = radius + spacing;
  const bucketColumns = Math.ceil(width / BUCKET_SIZE);
  const bucketRows = Math.ceil(height / BUCKET_SIZE);
  const buckets: Bucket[] = Array.from({ length: bucketColumns * bucketRows }, () => ({
    edges: [],
    vertices: [],
    polygons: []
  }));

  const forBuckets = (minX: number, minY: number, maxX: number, maxY: number, visit: (bucket: Bucket) => void) => {
    const fromX = Math.max(0, Math.floor(minX / BUCKET_SIZE));
    const toX = Math.min(bucketColumns - 1, Math.floor(maxX / BUCKET_SIZE));
    const fromY = Math.max(0, Math.floor(minY / BUCKET_SIZE));
    const toY = Math.min(bucketRows - 1, Math.floor(maxY / BUCKET_SIZE));

    for (let y = fromY; y <= toY; y++) {
      for (let x = fromX; x <= toX; x++) {
        visit(buckets[y * bucketColumns + x]);
      }
    }
  };

  // The wall blocks tanks like polygon edges do. Its corners need no entry in `vertices`: the wall is convex, so
  // its corners point away from the open space and cannot poke into a step between two free positions.
  for (const [index, a] of boundary.entries()) {
    const b = boundary[(index + 1) % boundary.length];
    forBuckets(Math.min(a.x, b.x) - reach, Math.min(a.y, b.y) - reach, Math.max(a.x, b.x) + reach,
      Math.max(a.y, b.y) + reach, (bucket) => bucket.edges.push(a.x, a.y, b.x, b.y));
  }

  for (const polygon of polygons) {
    const xs = polygon.map((point) => point.x);
    const ys = polygon.map((point) => point.y);
    forBuckets(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys), (bucket) => bucket.polygons.push(polygon));

    for (const [index, a] of polygon.entries()) {
      const b = polygon[(index + 1) % polygon.length];
      forBuckets(Math.min(a.x, b.x) - reach, Math.min(a.y, b.y) - reach, Math.max(a.x, b.x) + reach,
        Math.max(a.y, b.y) + reach, (bucket) => bucket.edges.push(a.x, a.y, b.x, b.y));
      forBuckets(a.x - reach, a.y - reach, a.x + reach, a.y + reach, (bucket) => bucket.vertices.push(a.x, a.y));
    }
  }

  const radiusSquared = radius * radius;
  const columns = Math.floor(width / spacing);
  const rows = Math.floor(height / spacing);
  const count = columns * rows;
  // Positions are computed from their index rather than stored, to avoid allocating tens of thousands of objects.
  const xOf = (index: number) => (index % columns + 0.5) * spacing;
  const yOf = (index: number) => (Math.floor(index / columns) + 0.5) * spacing;
  const bucketOf = new Int32Array(count);
  const free = new Uint8Array(count);

  for (let index = 0; index < count; index++) {
    const x = xOf(index);
    const y = yOf(index);
    bucketOf[index] = Math.min(bucketRows - 1, Math.floor(y / BUCKET_SIZE)) * bucketColumns +
      Math.min(bucketColumns - 1, Math.floor(x / BUCKET_SIZE));

    // Inside the wall and (checked below with the other walls) at least `radius` from it keeps the whole tank inside.
    if (!insideConvex({ x, y }, boundary)) {
      continue;
    }

    const bucket = buckets[bucketOf[index]];
    const walls = bucket.edges;
    let clear = true;

    for (let wall = 0; wall < walls.length && clear; wall += 4) {
      clear = segmentDistanceSquared(x, y, walls[wall], walls[wall + 1], walls[wall + 2], walls[wall + 3]) >= radiusSquared;
    }

    free[index] = Number(clear && !bucket.polygons.some((polygon) => pointInPolygon({ x, y }, polygon)));
  }

  // Both ends of a step are at least `radius` from every edge and the step is shorter than `radius`,
  // so the step can only come too close to a wall where a polygon corner pokes towards it.
  const canStep = (from: number, to: number): boolean => {
    if (free[to] !== 1) {
      return false;
    }

    const ax = xOf(from);
    const ay = yOf(from);
    const bx = xOf(to);
    const by = yOf(to);
    const corners = buckets[bucketOf[from]].vertices;

    for (let corner = 0; corner < corners.length; corner += 2) {
      if (segmentDistanceSquared(corners[corner], corners[corner + 1], ax, ay, bx, by) < radiusSquared) {
        return false;
      }
    }

    return true;
  };

  // Every position joins exactly one area, so one queue holds all areas back to back.
  const visited = new Uint8Array(count);
  const queue = new Int32Array(count);
  const areas: { start: number; end: number }[] = [];
  let tail = 0;

  for (let seed = 0; seed < count; seed++) {
    if (!free[seed] || visited[seed]) {
      continue;
    }

    const start = tail;
    queue[tail++] = seed;
    visited[seed] = 1;

    const visit = (from: number, to: number) => {
      if (!visited[to] && canStep(from, to)) {
        visited[to] = 1;
        queue[tail++] = to;
      }
    };

    for (let cursor = start; cursor < tail; cursor++) {
      const current = queue[cursor];
      const column = current % columns;

      if (column > 0) {
        visit(current, current - 1);
      }

      if (column < columns - 1) {
        visit(current, current + 1);
      }

      if (current >= columns) {
        visit(current, current - columns);
      }

      if (current + columns < count) {
        visit(current, current + columns);
      }
    }

    areas.push({ start, end: tail });
  }

  areas.sort((a, b) => (b.end - b.start) - (a.end - a.start));
  const main = areas[0] ? queue.subarray(areas[0].start, areas[0].end) : new Int32Array(0);
  const mainArea = new Float64Array(main.length * 2);

  for (const [position, index] of main.entries()) {
    mainArea[position * 2] = xOf(index);
    mainArea[position * 2 + 1] = yOf(index);
  }

  return {
    areaSizes: areas.map((area) => area.end - area.start),
    cutOff: areas.slice(1).map((area) => Array.from(queue.subarray(area.start, area.end), (index) => ({
      x: xOf(index),
      y: yOf(index)
    }))),
    mainArea,
    spacing,
    radius,
    outside: polygons.flatMap((polygon, index) => polygon.every((point) => insideConvex(point, boundary)) ? [] : [index])
  };
}

/** Explains why the map is not playable, or returns null if it is. */
export function playabilityProblem(report: PlayabilityReport): string | null {
  const outside = report.outside.length;

  if (outside > 0) {
    return `${outside} ${outside === 1 ? "polygon reaches" : "polygons reach"} outside the arena wall.`;
  }

  if (report.areaSizes.length === 0) {
    return "There is no open space large enough for a tank.";
  }

  if (report.areaSizes.length > 1) {
    const isolated = report.areaSizes.length - 1;
    return `${isolated} ${isolated === 1 ? "area is" : "areas are"} cut off from the rest of the map, ` +
      "so tanks cannot reach every part of it.";
  }

  return null;
}
