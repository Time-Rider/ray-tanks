export interface Vector {
  x: number;
  y: number;
}

export interface Segment {
  a: Vector;
  b: Vector;
}

export interface RayHit {
  distance: number;
  point: Vector;
  normal: Vector;
}

export const EPSILON = 1e-7;
export const add = (a: Vector, b: Vector): Vector => ({
  x: a.x + b.x,
  y: a.y + b.y
});
export const subtract = (a: Vector, b: Vector): Vector => ({
  x: a.x - b.x,
  y: a.y - b.y
});
export const scale = (v: Vector, n: number): Vector => ({
  x: v.x * n,
  y: v.y * n
});
export const dot = (a: Vector, b: Vector): number => a.x * b.x + a.y * b.y;
export const cross = (a: Vector, b: Vector): number => a.x * b.y - a.y * b.x;
export const length = (v: Vector): number => Math.hypot(v.x, v.y);
export const distance = (a: Vector, b: Vector): number => length(subtract(a, b));

export const normalize = (v: Vector): Vector => {
  const magnitude = length(v);
  return magnitude > EPSILON ? scale(v, 1 / magnitude) : {
    x: 0,
    y: 0
  };
};

export const fromAngle = (angle: number): Vector => ({
  x: Math.cos(angle),
  y: Math.sin(angle)
});

export const reflect = (direction: Vector, normal: Vector): Vector => {
  const unitNormal = normalize(normal);
  return subtract(direction, scale(unitNormal, 2 * dot(direction, unitNormal)));
};

export function edges(polygon: readonly Vector[]): Segment[] {
  return polygon.map((point, index) => ({
    a: point,
    b: polygon[(index + 1) % polygon.length]
  }));
}

export function pointInPolygon(point: Vector, polygon: readonly Vector[]): boolean {
  let inside = false;

  for (const { a, b } of edges(polygon)) {
    if ((a.y > point.y) !== (b.y > point.y) &&
      point.x < (b.x - a.x) * (point.y - a.y) / (b.y - a.y) + a.x) {
      inside = !inside;
    }
  }

  return inside;
}

export function distanceToSegment(point: Vector, segment: Segment): number {
  const side = subtract(segment.b, segment.a);
  const squared = dot(side, side);

  if (squared <= EPSILON * EPSILON) {
    return distance(point, segment.a);
  }

  const t = Math.max(0, Math.min(1, dot(subtract(point, segment.a), side) / squared));
  return distance(point, add(segment.a, scale(side, t)));
}

export function circleTouchesPolygon(center: Vector, radius: number, polygon: Vector[]): boolean {
  return pointInPolygon(center, polygon) ||
    edges(polygon).some((edge) => distanceToSegment(center, edge) < radius);
}

export function circleInsidePolygon(center: Vector, radius: number, polygon: Vector[]): boolean {
  return pointInPolygon(center, polygon) &&
    edges(polygon).every((edge) => distanceToSegment(center, edge) >= radius);
}

// Direction is normalized so the returned parameter is a world-space distance.
export function raySegment(origin: Vector, direction: Vector, segment: Segment): RayHit | null {
  const side = subtract(segment.b, segment.a);
  const denominator = cross(direction, side);

  if (Math.abs(denominator) < EPSILON) {
    return null;
  }

  const offset = subtract(segment.a, origin);
  const t = cross(offset, side) / denominator;
  const u = cross(offset, direction) / denominator;

  if (t <= EPSILON || u < -EPSILON || u > 1 + EPSILON) {
    return null;
  }

  return {
    distance: t,
    point: add(origin, scale(direction, t)),
    normal: normalize({
      x: -side.y,
      y: side.x
    })
  };
}

export function rayCircle(origin: Vector, direction: Vector, center: Vector, radius: number): number | null {
  const offset = subtract(origin, center);
  const projection = dot(offset, direction);
  const discriminant = projection * projection - (dot(offset, offset) - radius * radius);

  if (discriminant < 0) {
    return null;
  }

  const root = Math.sqrt(discriminant);
  const near = -projection - root;
  const far = -projection + root;

  if (near > EPSILON) {
    return near;
  }

  return far > EPSILON ? far : null;
}

export function nearestWall(origin: Vector, direction: Vector, walls: Segment[]): RayHit | null {
  let closest: RayHit | null = null;
  let combinedNormal: Vector = {
    x: 0,
    y: 0
  };

  for (const wall of walls) {
    const hit = raySegment(origin, direction, wall);

    if (!hit) {
      continue;
    }

    const facingNormal = dot(hit.normal, direction) > 0 ? scale(hit.normal, -1) : hit.normal;

    if (!closest || hit.distance < closest.distance - EPSILON) {
      closest = hit;
      combinedNormal = facingNormal;
    } else if (Math.abs(hit.distance - closest.distance) <= EPSILON) {
      combinedNormal = add(combinedNormal, facingNormal);
    }
  }

  if (closest && length(combinedNormal) > EPSILON) {
    closest.normal = normalize(combinedNormal);
  }

  return closest;
}
