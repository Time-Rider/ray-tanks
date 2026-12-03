import { test } from "node:test";
import assert from "node:assert/strict";
import {
  closeProblem, MAP_HEIGHT, MAP_WIDTH, MIN_POINT_SPACING, nextPointProblem, pointTouchesPolygon, polygonArea,
  polygonAt, segmentsIntersect, snapToMap
} from "../src/map-polygons.ts";
import type { Vector } from "../src/geometry.ts";

const p = (x: number, y: number): Vector => ({ x, y });

/** Adds points one by one, failing if any is rejected. */
function polyline(...points: Vector[]): Vector[] {
  return polylineBeside([], ...points);
}

/** Like polyline, with existing polygons on the map. */
function polylineBeside(others: Vector[][], ...points: Vector[]): Vector[] {
  const result: Vector[] = [];

  for (const point of points) {
    assert.equal(nextPointProblem(result, point, others), null, `point ${point.x},${point.y}`);
    result.push(point);
  }

  return result;
}

test("points snap to whole map units inside the map", () => {
  assert.deepEqual(snapToMap(p(10.4, 20.6)), p(10, 21));
  assert.deepEqual(snapToMap(p(-5, -0.2)), p(0, 0));
  assert.deepEqual(snapToMap(p(MAP_WIDTH + 3, MAP_HEIGHT + 9)), p(MAP_WIDTH, MAP_HEIGHT));
});

test("polygon area ignores winding direction", () => {
  const square = [p(0, 0), p(10, 0), p(10, 10), p(0, 10)];
  assert.equal(polygonArea(square), 100);
  assert.equal(polygonArea([...square].reverse()), 100);
  assert.equal(polygonArea([p(0, 0), p(5, 5), p(10, 10)]), 0);
});

test("segment intersection covers crossing, touching, overlapping, and separate segments", () => {
  assert.equal(segmentsIntersect(p(0, 0), p(10, 10), p(0, 10), p(10, 0)), true);
  assert.equal(segmentsIntersect(p(0, 0), p(10, 0), p(5, 0), p(5, 10)), true);
  assert.equal(segmentsIntersect(p(0, 0), p(10, 0), p(10, 0), p(20, 5)), true);
  assert.equal(segmentsIntersect(p(0, 0), p(10, 0), p(5, 0), p(15, 0)), true);
  assert.equal(segmentsIntersect(p(0, 0), p(10, 0), p(11, 0), p(15, 0)), false);
  assert.equal(segmentsIntersect(p(0, 0), p(10, 0), p(0, 1), p(10, 1)), false);
  assert.equal(segmentsIntersect(p(0, 0), p(10, 10), p(6, 5), p(20, 5)), false);
});

test("any first point is accepted and later points build a polyline", () => {
  assert.equal(nextPointProblem([], p(0, 0)), null);
  assert.deepEqual(polyline(p(100, 100), p(200, 100), p(200, 200), p(100, 200)).length, 4);
});

test("points too close to an existing point of the polygon are rejected", () => {
  const points = polyline(p(100, 100), p(200, 100));
  assert.match(nextPointProblem(points, p(200, 100)) ?? "", /Too close/);
  assert.match(nextPointProblem(points, p(200 + MIN_POINT_SPACING - 1, 100)) ?? "", /Too close/);
  assert.match(nextPointProblem(points, p(103, 104)) ?? "", /Too close/);
  assert.equal(nextPointProblem(points, p(200 + MIN_POINT_SPACING, 100)), null);
});

test("clicking the first point again points the user to right-click", () => {
  const points = polyline(p(100, 100), p(200, 100), p(150, 200));
  assert.match(nextPointProblem(points, p(101, 101)) ?? "", /Right-click to close/);
});

test("an edge that crosses or touches an earlier edge is rejected", () => {
  const points = polyline(p(0, 0), p(100, 0), p(100, 100), p(50, 100));
  assert.match(nextPointProblem(points, p(50, -50)) ?? "", /cannot cross/);
  assert.match(nextPointProblem(points, p(50, 0)) ?? "", /cannot cross/);
  assert.match(nextPointProblem(points, p(100, 50)) ?? "", /cannot cross/);
  assert.equal(nextPointProblem(points, p(0, 100)), null);
});

test("an edge that doubles back along the previous edge is rejected", () => {
  const points = polyline(p(0, 0), p(100, 0));
  assert.match(nextPointProblem(points, p(50, 0)) ?? "", /double back/);
  assert.match(nextPointProblem(points, p(-50, 0)) ?? "", /cannot cross|double back/);
  assert.equal(nextPointProblem(points, p(200, 0)), null, "continuing straight on is allowed");
});

test("closing requires three points and a simple polygon with area", () => {
  assert.match(closeProblem([]) ?? "", /at least 3 points/);
  assert.match(closeProblem(polyline(p(0, 0), p(10, 0))) ?? "", /at least 3 points/);
  assert.equal(closeProblem(polyline(p(0, 0), p(100, 0), p(50, 80))), null);
  assert.match(closeProblem(polyline(p(0, 0), p(50, 0), p(100, 0))) ?? "", /double back|no area/);
  // Not collinear, but a sliver with an area of 0.5 square units.
  assert.match(closeProblem(polyline(p(0, 0), p(9, 1), p(17, 2))) ?? "", /no area/);
});

test("closing is rejected when the closing edge would cross another edge", () => {
  // The closing edge from (100, 50) back to (0, 0) cuts through the edge (50, 100)-(100, 0).
  const points = polyline(p(0, 0), p(50, 100), p(100, 0), p(100, 50));
  assert.match(closeProblem(points) ?? "", /cross another edge/);
  assert.equal(closeProblem(polyline(p(0, 0), p(100, 0), p(100, 100), p(0, 100))), null);
});

test("closing is rejected when the closing edge folds back over the first or last edge", () => {
  // (0, 0), (50, 50), and (100, 100) are collinear, so closing overlaps the last edge.
  assert.match(closeProblem(polyline(p(0, 0), p(0, 100), p(50, 50), p(100, 100))) ?? "", /double back/);
  // Closing from (100, 100) to (0, 0) runs along the first edge (0, 0)-(50, 50).
  assert.match(closeProblem(polyline(p(0, 0), p(50, 50), p(0, 100), p(100, 100))) ?? "", /double back/);
});

test("the eraser finds the topmost polygon under or near the pointer", () => {
  const bottom = [p(0, 0), p(100, 0), p(100, 100), p(0, 100)];
  const top = [p(50, 50), p(150, 50), p(150, 150), p(50, 150)];
  const polygons = [bottom, top];
  assert.equal(polygonAt(polygons, p(25, 25)), 0);
  assert.equal(polygonAt(polygons, p(75, 75)), 1, "overlap prefers the polygon drawn last");
  assert.equal(polygonAt(polygons, p(125, 125)), 1);
  assert.equal(polygonAt(polygons, p(200, 200)), -1);
  assert.equal(polygonAt(polygons, p(153, 100)), -1);
  assert.equal(polygonAt(polygons, p(153, 100), 4), 1, "tolerance accepts clicks just outside an edge");
  assert.equal(polygonAt([], p(0, 0)), -1);
});

// An existing 100 x 100 square from (100, 100) to (200, 200).
const existing = [[p(100, 100), p(200, 100), p(200, 200), p(100, 200)]];

test("points inside or on the boundary of another polygon are rejected", () => {
  assert.equal(pointTouchesPolygon(p(150, 150), existing[0]), true);
  assert.equal(pointTouchesPolygon(p(150, 100), existing[0]), true, "on an edge");
  assert.equal(pointTouchesPolygon(p(200, 200), existing[0]), true, "on a vertex");
  assert.equal(pointTouchesPolygon(p(201, 150), existing[0]), false);

  for (const point of [p(150, 150), p(100, 150), p(200, 200)]) {
    assert.match(nextPointProblem([], point, existing) ?? "", /inside or on another polygon/, `${point.x},${point.y}`);
    assert.match(nextPointProblem(polylineBeside(existing, p(0, 0)), point, existing) ?? "",
      /inside or on another polygon/);
  }

  assert.equal(nextPointProblem([], p(250, 150), existing), null);
});

test("edges that cross or touch another polygon are rejected", () => {
  const start = polylineBeside(existing, p(50, 150));
  assert.match(nextPointProblem(start, p(250, 150), existing) ?? "", /new edge would cross or touch another polygon/);
  // Passing exactly through a corner counts as touching.
  assert.match(nextPointProblem(polylineBeside(existing, p(50, 50)), p(250, 250), existing) ?? "",
    /cross or touch another polygon/);
  // Running along an edge line beyond the square also touches it.
  assert.match(nextPointProblem(polylineBeside(existing, p(50, 100)), p(250, 100), existing) ?? "",
    /cross or touch another polygon/);
  assert.equal(nextPointProblem(start, p(50, 300), existing), null);
  assert.equal(nextPointProblem(polylineBeside(existing, p(50, 99)), p(250, 99), existing), null, "a gap of 1 unit is fine");
});

test("closing edges that cross or touch another polygon are rejected", () => {
  // A "U" around the left, bottom, and right of the square; closing it would cut across the square.
  const around = polylineBeside(existing, p(50, 150), p(50, 250), p(250, 250), p(250, 150));
  assert.match(closeProblem(around, existing) ?? "", /closing edge would cross or touch another polygon/);
  assert.equal(closeProblem(around), null, "the same shape is fine on an empty map");
});

test("a polygon that would enclose another polygon is rejected", () => {
  const enclosing = polylineBeside(existing, p(50, 50), p(250, 50), p(250, 250), p(50, 250));
  assert.match(closeProblem(enclosing, existing) ?? "", /would enclose another polygon/);
  const beside = polylineBeside(existing, p(250, 50), p(400, 50), p(400, 250), p(250, 250));
  assert.equal(closeProblem(beside, existing), null);
});

test("polygons drawn in a gap between others are accepted", () => {
  const others = [...existing, [p(300, 100), p(400, 100), p(400, 200), p(300, 200)]];
  const between = polylineBeside(others, p(210, 100), p(290, 100), p(290, 200), p(210, 200));
  assert.equal(closeProblem(between, others), null);
});
