import { EPSILON, type Segment } from "../../geometry.ts";

/**
 * Walls packed into flat arrays for fast, allocation-free beam tracing. Bots trace thousands
 * of beams per second while planning; this follows the same rules as `traceLaser` (including
 * corners, where the normals of walls hit at the same distance are combined), and plans are
 * confirmed with `traceLaser` before they are used.
 */
export class WallSet {
  readonly count: number;
  /** Per wall: start x, start y, side x, side y, unit normal x, unit normal y. */
  readonly data: Float64Array;

  constructor(walls: readonly Segment[]) {
    this.count = walls.length;
    this.data = new Float64Array(walls.length * 6);

    walls.forEach((wall, index) => {
      const sx = wall.b.x - wall.a.x;
      const sy = wall.b.y - wall.a.y;
      const length = Math.hypot(sx, sy);
      const offset = index * 6;
      this.data[offset] = wall.a.x;
      this.data[offset + 1] = wall.a.y;
      this.data[offset + 2] = sx;
      this.data[offset + 3] = sy;
      this.data[offset + 4] = length > EPSILON ? -sy / length : 0;
      this.data[offset + 5] = length > EPSILON ? sx / length : 0;
    });
  }
}

const wallSets = new WeakMap<readonly Segment[], WallSet>();

/** The packed form of an arena's walls, built once per wall list. */
export function wallSetFor(walls: readonly Segment[]): WallSet {
  let set = wallSets.get(walls);

  if (!set) {
    set = new WallSet(walls);
    wallSets.set(walls, set);
  }

  return set;
}

/** A circle a beam can hit. */
export interface RayTarget {
  id: number;
  x: number;
  y: number;
  radius: number;
}

export interface CastResult {
  hitId: number | null;
  reflections: number;
}

/**
 * Traces a beam from (x, y) in direction (dx, dy) (a unit vector) for up to `maxBounces`
 * reflections. Each straight piece is reported to `onSegment` with its start, end, and the
 * number of reflections before it. Stops at the first target hit.
 */
export function castBeam(
  walls: WallSet, x: number, y: number, dx: number, dy: number, maxBounces: number,
  targets: readonly RayTarget[], onSegment?: (fromX: number, fromY: number, toX: number, toY: number, bounces: number) => void
): CastResult {
  const data = walls.data;
  let reflections = 0;

  for (let impact = 0; impact <= maxBounces; impact++) {
    let best = Infinity;
    let normalX = 0;
    let normalY = 0;

    for (let wall = 0, offset = 0; wall < walls.count; wall++, offset += 6) {
      const sx = data[offset + 2];
      const sy = data[offset + 3];
      const denominator = dx * sy - dy * sx;

      if (Math.abs(denominator) < EPSILON) {
        continue;
      }

      const ox = data[offset] - x;
      const oy = data[offset + 1] - y;
      const t = (ox * sy - oy * sx) / denominator;
      const u = (ox * dy - oy * dx) / denominator;

      if (t <= EPSILON || u < -EPSILON || u > 1 + EPSILON) {
        continue;
      }

      let nx = data[offset + 4];
      let ny = data[offset + 5];

      if (nx * dx + ny * dy > 0) {
        nx = -nx;
        ny = -ny;
      }

      if (t < best - EPSILON) {
        best = t;
        normalX = nx;
        normalY = ny;
      } else if (Math.abs(t - best) <= EPSILON) {
        normalX += nx;
        normalY += ny;
      }
    }

    let hitId: number | null = null;
    let hitDistance = best;

    for (const target of targets) {
      const ox = x - target.x;
      const oy = y - target.y;
      const projection = ox * dx + oy * dy;
      const discriminant = projection * projection - (ox * ox + oy * oy - target.radius * target.radius);

      if (discriminant < 0) {
        continue;
      }

      const root = Math.sqrt(discriminant);
      const near = -projection - root;
      const far = -projection + root;
      const distanceToTarget = near > EPSILON ? near : far > EPSILON ? far : Infinity;

      if (distanceToTarget < hitDistance) {
        hitDistance = distanceToTarget;
        hitId = target.id;
      }
    }

    if (hitId !== null) {
      onSegment?.(x, y, x + dx * hitDistance, y + dy * hitDistance, reflections);
      return { hitId, reflections };
    }

    if (best === Infinity) {
      break;
    }

    const endX = x + dx * best;
    const endY = y + dy * best;
    onSegment?.(x, y, endX, endY, reflections);

    if (impact === maxBounces) {
      break;
    }

    const length = Math.hypot(normalX, normalY);

    if (length > EPSILON) {
      normalX /= length;
      normalY /= length;
    }

    const along = dx * normalX + dy * normalY;
    dx -= 2 * along * normalX;
    dy -= 2 * along * normalY;
    const headingLength = Math.hypot(dx, dy);
    dx /= headingLength;
    dy /= headingLength;
    x = endX + dx * 0.0001;
    y = endY + dy * 0.0001;
    reflections++;
  }

  return { hitId: null, reflections };
}
