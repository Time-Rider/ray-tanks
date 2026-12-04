import { test } from "node:test";
import assert from "node:assert/strict";
import {
  closeProblem, insideMap, DEFAULT_MAP_BOUNDARY, mapBoundary, MAP_HEIGHT, MAP_WIDTH, MIN_POINT_SPACING, nextPointProblem, pointTouchesPolygon,
  polygonArea, polygonAt, segmentsIntersect, snapToMap
} from "../src/map-polygons.ts";
import { distanceToSegment, edges, type Vector } from "../src/geometry.ts";
import { CORNER_CUT_RANGES, type CornerCuts } from "../src/arena-boundary.ts";

/** A point in map units. */
const v = (x: number, y: number): Vector => ({ x, y });
/** Test shapes are drawn relative to (300, 200), which keeps every point well inside the map's wall. */
const p = (x: number, y: number): Vector => v(x + 300, y + 200);
const distanceToWall = (point: Vector) => Math.min(...edges(DEFAULT_MAP_BOUNDARY).map((edge) => distanceToSegment(point, edge)));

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

test("the map's wall is the arena shape with cut corners, inset from the map's edges", () => {
  assert.deepEqual(DEFAULT_MAP_BOUNDARY, [v(120, 32), v(1080, 32), v(1164, 126), v(1164, 594), v(1080, 688), v(120, 688),
    v(36, 594), v(36, 126)]);
  assert.equal(insideMap(v(600, 360), DEFAULT_MAP_BOUNDARY), true);
  assert.equal(insideMap(v(600, 32), DEFAULT_MAP_BOUNDARY), true, "on the wall");
  assert.equal(insideMap(v(600, 31), DEFAULT_MAP_BOUNDARY), false);
  assert.equal(insideMap(v(40, 40), DEFAULT_MAP_BOUNDARY), false, "in a cut corner");
  assert.equal(insideMap(v(0, 0), DEFAULT_MAP_BOUNDARY), false);
});

test("points snap to whole map units, and points beyond the wall snap onto it", () => {
  assert.deepEqual(snapToMap(v(310.4, 220.6), DEFAULT_MAP_BOUNDARY), v(310, 221));
  assert.deepEqual(snapToMap(v(600, -20), DEFAULT_MAP_BOUNDARY), v(600, 32));
  assert.deepEqual(snapToMap(v(MAP_WIDTH + 3, 300.2), DEFAULT_MAP_BOUNDARY), v(1164, 300));
  assert.deepEqual(snapToMap(v(119.6, 31), DEFAULT_MAP_BOUNDARY), v(120, 32), "onto a corner of the wall");

  // Clicks in a cut corner or off the map land on the nearest part of the wall.
  for (const point of [v(-5, -0.2), v(40, 40), v(MAP_WIDTH + 3, MAP_HEIGHT + 9), v(1150, 20), v(10, 700)]) {
    const snapped = snapToMap(point, DEFAULT_MAP_BOUNDARY);
    assert.equal(insideMap(snapped, DEFAULT_MAP_BOUNDARY), true, `${point.x},${point.y} snaps inside`);
    assert.ok(distanceToWall(snapped) < 1.5, `${point.x},${point.y} snaps onto the wall`);
  }

  for (let x = -100; x <= MAP_WIDTH + 100; x += 7) {
    for (let y = -100; y <= MAP_HEIGHT + 100; y += 7) {
      assert.equal(insideMap(snapToMap(v(x, y), DEFAULT_MAP_BOUNDARY), DEFAULT_MAP_BOUNDARY), true, `${x},${y}`);
    }
  }
});

test("points outside the wall are rejected", () => {
  assert.match(nextPointProblem([], v(40, 40)) ?? "", /inside the arena wall/);
  assert.match(nextPointProblem(polyline(p(0, 0)), v(600, 20)) ?? "", /inside the arena wall/);
  assert.equal(nextPointProblem([], v(600, 32)), null, "points on the wall are allowed");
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

test("the first point cannot be added again; the message says how to close the polygon", () => {
  const points = polyline(p(100, 100), p(200, 100), p(150, 200));
  assert.match(nextPointProblem(points, p(101, 101)) ?? "", /Click it or right-click to close/);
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

test("each map's own wall decides where points snap and whether a polygon can be closed", () => {
  // The deepest cuts: a click at (100, 60) is inside the medium wall but beyond this one.
  const deepest = CORNER_CUT_RANGES.map(([min, max], index) => [max, min, max, min, min, max, min, max][index]) as unknown as CornerCuts;
  const wall = mapBoundary(deepest);
  assert.equal(insideMap(v(100, 60), DEFAULT_MAP_BOUNDARY), true);
  assert.equal(insideMap(v(100, 60), wall), false);
  const snapped = snapToMap(v(100, 60), wall);
  assert.equal(insideMap(snapped, wall), true);
  assert.ok(Math.min(...edges(wall).map((edge) => distanceToSegment(snapped, edge))) < 1.5);
  assert.match(nextPointProblem([], v(100, 60), [], wall) ?? "", /inside the arena wall/);

  // A polygon started inside the medium wall cannot be closed after the wall changes to leave it outside.
  const started = polyline(v(100, 60), v(300, 80), v(200, 200));
  assert.equal(closeProblem(started), null);
  assert.match(closeProblem(started, [], wall) ?? "", /outside the arena wall/);
});
