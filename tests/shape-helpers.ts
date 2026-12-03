import { cross, distanceToSegment, edges, subtract, type Segment, type Vector } from "../src/geometry.ts";
import { signedArea } from "../src/obstacle-shapes.ts";

export function reflexCount(polygon: Vector[]): number {
  return polygon.filter((point, index) => {
    const next = polygon[(index + 1) % polygon.length];
    const after = polygon[(index + 2) % polygon.length];
    return cross(subtract(next, point), subtract(after, next)) < 0;
  }).length;
}

export function convexHull(points: Vector[]): Vector[] {
  const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  const build = (input: Vector[]) => {
    const hull: Vector[] = [];

    for (const point of input) {
      while (hull.length >= 2 &&
        cross(subtract(hull[hull.length - 1], hull[hull.length - 2]), subtract(point, hull[hull.length - 1])) <= 0) {
        hull.pop();
      }

      hull.push(point);
    }

    return hull.slice(0, -1);
  };
  return [
    ...build(sorted),
    ...build([...sorted].reverse())
  ];
}

// 1 for convex polygons; lower values mean deeper notches and pockets.
export function solidity(polygon: Vector[]): number {
  return signedArea(polygon) / Math.abs(signedArea(convexHull(polygon)));
}

function segmentsCross(first: Segment, second: Segment): boolean {
  const side = (segment: Segment, point: Vector) => cross(subtract(segment.b, segment.a), subtract(point, segment.a));
  return side(first, second.a) * side(first, second.b) < 0 && side(second, first.a) * side(second, first.b) < 0;
}

export function segmentGap(first: Segment, second: Segment): number {
  if (segmentsCross(first, second)) {
    return 0;
  }

  return Math.min(
    distanceToSegment(first.a, second),
    distanceToSegment(first.b, second),
    distanceToSegment(second.a, first),
    distanceToSegment(second.b, first)
  );
}

// True when no two non-adjacent edges cross or touch.
export function isSimplePolygon(polygon: Vector[]): boolean {
  const sides = edges(polygon);

  for (let first = 0; first < sides.length; first++) {
    const last = first === 0 ? sides.length - 1 : sides.length;

    for (let second = first + 2; second < last; second++) {
      if (segmentGap(sides[first], sides[second]) < 1e-9) {
        return false;
      }
    }
  }

  return true;
}
