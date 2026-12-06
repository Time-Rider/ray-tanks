import { test } from "node:test";
import assert from "node:assert/strict";
import {
  circleInsidePolygon, circleTouchesPolygon, distanceToSegment, edges, nearestWall, normalize,
  rayCircle, raySegment, reflect
} from "../src/geometry.ts";
import { MAX_MIRROR_TURNS, traceLaser } from "../src/laser.ts";
import { reflectionCases } from "./reflection-cases.ts";

const square = [
  {
    x: 0,
    y: 0
  },
  {
    x: 100,
    y: 0
  },
  {
    x: 100,
    y: 100
  },
  {
    x: 0,
    y: 100
  }
];

test("reflection agrees with exact rational results across thousands of angled walls", () => {
  let count = 0;

  for (const [dx, dy, nx, ny, expectedX, expectedY, denominator] of reflectionCases()) {
    const result = reflect({
      x: dx,
      y: dy
    }, {
      x: nx,
      y: ny
    });
    assert.ok(Math.abs(result.x - expectedX / denominator) < 1e-10, `x for ${dx},${dy} against ${nx},${ny}`);
    assert.ok(Math.abs(result.y - expectedY / denominator) < 1e-10, `y for ${dx},${dy} against ${nx},${ny}`);
    count++;
  }

  assert.equal(count, 9600);
});

test("ray intersection uses segment bounds and returns correct angled surface normal", () => {
  const hit = raySegment({
    x: 0,
    y: 0
  }, {
    x: 1,
    y: 0
  }, {
    a: {
      x: 4,
      y: -2
    },
    b: {
      x: 6,
      y: 2
    }
  });
  assert.ok(hit);
  assert.equal(hit.distance, 5);
  const reflected = reflect({
    x: 1,
    y: 0
  }, hit.normal);
  assert.ok(Math.abs(reflected.x + 0.6) < 1e-10);
  assert.ok(Math.abs(reflected.y - 0.8) < 1e-10);
  assert.equal(raySegment({
    x: 0,
    y: 5
  }, {
    x: 1,
    y: 0
  }, {
    a: {
      x: 4,
      y: -2
    },
    b: {
      x: 6,
      y: 2
    }
  }), null);
  assert.equal(raySegment({
    x: 0,
    y: 0
  }, {
    x: 1,
    y: 0
  }, {
    a: {
      x: 1,
      y: 0
    },
    b: {
      x: 5,
      y: 0
    }
  }), null);
});

test("circle collision covers polygon interior, edge, corner and boundary", () => {
  assert.equal(circleTouchesPolygon({
    x: 50,
    y: 50
  }, 5, square), true);
  assert.equal(circleTouchesPolygon({
    x: -3,
    y: 50
  }, 5, square), true);
  assert.equal(circleTouchesPolygon({
    x: -3,
    y: -3
  }, 5, square), true);
  assert.equal(circleTouchesPolygon({
    x: -10,
    y: 50
  }, 5, square), false);
  assert.equal(circleInsidePolygon({
    x: 5,
    y: 50
  }, 5, square), true);
  assert.equal(circleInsidePolygon({
    x: 4,
    y: 50
  }, 5, square), false);
  assert.equal(distanceToSegment({
    x: 3,
    y: 4
  }, {
    a: {
      x: 0,
      y: 0
    },
    b: {
      x: 0,
      y: 0
    }
  }), 5);
});

test("ray circle detects nearest intersection and misses", () => {
  assert.equal(rayCircle({
    x: 0,
    y: 0
  }, {
    x: 1,
    y: 0
  }, {
    x: 10,
    y: 0
  }, 2), 8);
  assert.equal(rayCircle({
    x: 0,
    y: 0
  }, {
    x: 1,
    y: 0
  }, {
    x: 10,
    y: 3
  }, 2), null);
  assert.equal(rayCircle({
    x: 0,
    y: 0
  }, {
    x: 1,
    y: 0
  }, {
    x: -10,
    y: 0
  }, 2), null);
});

test("zero-direction and unobstructed lasers stop safely without hits", () => {
  const origin = { x: 50, y: 50 };
  assert.deepEqual(traceLaser(origin, { x: 0, y: 0 }, edges(square), [], 0, 3), {
    points: [origin],
    hitId: null,
    reflections: 0,
    ownerId: 0,
    legs: [{ start: 0, ownerId: 0 }],
    bends: [],
    deflections: []
  });
  assert.deepEqual(traceLaser(origin, { x: 1, y: 0 }, [], [], 0, 3), {
    points: [origin],
    hitId: null,
    reflections: 0,
    ownerId: 0,
    legs: [{ start: 0, ownerId: 0 }],
    bends: [],
    deflections: []
  });
});

test("a corner hit combines both wall normals before reflecting", () => {
  const result = traceLaser({ x: 50, y: 50 }, { x: 1, y: 1 }, edges(square), [], 0, 1);
  assert.equal(result.reflections, 1);
  assert.ok(Math.abs(result.points[1].x - 100) < 1e-6);
  assert.ok(Math.abs(result.points[1].y - 100) < 1e-6);
  assert.ok(Math.abs(result.points[2].x) < 1e-6);
  assert.ok(Math.abs(result.points[2].y) < 1e-6);
});

test("laser reflects three times, then stops at fourth wall", () => {
  const result = traceLaser({
    x: 50,
    y: 50
  }, normalize({
    x: 1,
    y: 0.2
  }), edges(square), [], 0, 3);
  assert.equal(result.reflections, 3);
  assert.equal(result.points.length, 5);
  assert.equal(result.hitId, null);
  assert.ok(result.points.every((point) => point.x >= -1e-6 && point.x <= 100 + 1e-6 && point.y >= -1e-6 && point.y <= 100 + 1e-6));
});

test("laser reflects at an angled obstacle rather than continuing through it", () => {
  const obstacle = [
    {
      x: 50,
      y: 30
    },
    {
      x: 70,
      y: 70
    },
    {
      x: 90,
      y: 30
    }
  ];
  const result = traceLaser({
    x: 10,
    y: 50
  }, {
    x: 1,
    y: 0
  }, [
    ...edges(square),
    ...edges(obstacle)
  ], [], 0, 1);
  assert.equal(result.reflections, 1);
  assert.equal(result.points.length, 3);
  assert.ok(Math.abs(result.points[1].x - 60) < 1e-6);
  const outgoing = normalize({
    x: result.points[2].x - result.points[1].x,
    y: result.points[2].y - result.points[1].y
  });
  assert.ok(Math.abs(outgoing.x + 0.6) < 1e-5);
  assert.ok(Math.abs(outgoing.y - 0.8) < 1e-5);
});

test("laser ignores its owner even after reflection and hits the nearest opponent", () => {
  const result = traceLaser({
    x: 50,
    y: 50
  }, {
    x: 1,
    y: 0
  }, edges(square), [
    {
      id: 0,
      position: {
        x: 50,
        y: 50
      },
      radius: 5
    },
    {
      id: 1,
      position: {
        x: 20,
        y: 50
      },
      radius: 5
    },
    {
      id: 2,
      position: {
        x: 10,
        y: 50
      },
      radius: 5
    }
  ], 0, 3);
  assert.equal(result.hitId, 1);
  assert.equal(result.reflections, 1);
  assert.ok(Math.abs(result.points.at(-1)!.x - 25) < 1e-6);
});

test("a laser hits an unobstructed target even when there are no walls", () => {
  const origin = { x: 10, y: 30 };
  const target = {
    id: 1,
    position: { x: 50, y: 30 },
    radius: 5
  };
  const trace = traceLaser(origin, { x: 4, y: 0 }, [], [target], 0, 3);
  assert.equal(trace.hitId, target.id);
  assert.equal(trace.reflections, 0);
  assert.deepEqual(trace.points, [
    origin,
    { x: 45, y: 30 }
  ]);
});

test("a wall shields a target until a clear reflected route is available", () => {
  const origin = { x: 50, y: 50 };
  const target = {
    id: 1,
    position: { x: 20, y: 50 },
    radius: 5
  };
  const noBounce = traceLaser(origin, { x: 1, y: 0 }, edges(square), [target], 0, 0);
  assert.equal(noBounce.hitId, null);
  assert.equal(noBounce.reflections, 0);
  assert.deepEqual(noBounce.points.at(-1), { x: 100, y: 50 });

  const oneBounce = traceLaser(origin, { x: 1, y: 0 }, edges(square), [target], 0, 1);
  assert.equal(oneBounce.hitId, target.id);
  assert.equal(oneBounce.reflections, 1);
  assert.ok(Math.abs(oneBounce.points.at(-1)!.x - 25) < 1e-6);
});

test("a target behind a wall cannot be hit by a zero-bounce laser", () => {
  const wall = {
    a: { x: 40, y: 0 },
    b: { x: 40, y: 100 }
  };
  const target = {
    id: 1,
    position: { x: 60, y: 50 },
    radius: 5
  };
  const trace = traceLaser({ x: 10, y: 50 }, { x: 1, y: 0 }, [wall], [target], 0, 0);
  assert.equal(trace.hitId, null);
  assert.equal(trace.reflections, 0);
  assert.deepEqual(trace.points.at(-1), { x: 40, y: 50 });
});

test("laser target selection uses distance rather than target array order", () => {
  const targets = [
    {
      id: 1,
      position: { x: 80, y: 50 },
      radius: 5
    },
    {
      id: 2,
      position: { x: 40, y: 50 },
      radius: 5
    }
  ];
  const trace = traceLaser({ x: 10, y: 50 }, { x: 1, y: 0 }, edges(square), targets, 0, 3);
  assert.equal(trace.hitId, 2);
  assert.equal(trace.reflections, 0);
  assert.deepEqual(trace.points.at(-1), { x: 35, y: 50 });
});

test("nearest wall is independent of wall order and segment winding", () => {
  const near = {
    a: { x: 40, y: 20 },
    b: { x: 40, y: 80 }
  };
  const far = {
    a: { x: 80, y: 20 },
    b: { x: 80, y: 80 }
  };
  const origin = { x: 10, y: 50 };
  const direction = { x: 1, y: 0 };
  const first = nearestWall(origin, direction, [far, near]);
  const reversed = nearestWall(origin, direction, [
    { a: near.b, b: near.a },
    { a: far.b, b: far.a }
  ]);
  assert.ok(first);
  assert.ok(reversed);
  assert.equal(first.distance, reversed.distance);
  assert.deepEqual(first.point, reversed.point);
  assert.ok(Math.abs(first.normal.x - reversed.normal.x) < 1e-10);
  assert.ok(Math.abs(first.normal.y - reversed.normal.y) < 1e-10);
  assert.equal(first.distance, 30);
  assert.deepEqual(first.point, { x: 40, y: 50 });
  assert.equal(first.normal.x, -1);
  assert.ok(Math.abs(first.normal.y) < 1e-10);
});

test("ray-circle intersections include tangency and exit from inside", () => {
  const direction = { x: 1, y: 0 };
  const center = { x: 10, y: 0 };
  assert.equal(rayCircle({ x: 0, y: 2 }, direction, center, 2), 10);
  assert.equal(rayCircle(center, direction, center, 2), 2);
  assert.equal(rayCircle({ x: 12, y: 0 }, direction, center, 2), null);
  assert.equal(rayCircle({ x: 12, y: 0 }, { x: -1, y: 0 }, center, 2), 4);
});

test("segment intersection accepts endpoints but ignores hits at the ray origin", () => {
  const segment = {
    a: { x: 20, y: 10 },
    b: { x: 20, y: 30 }
  };
  const endpoint = raySegment({ x: 0, y: 10 }, { x: 1, y: 0 }, segment);
  assert.ok(endpoint);
  assert.equal(endpoint.distance, 20);
  assert.deepEqual(endpoint.point, segment.a);
  assert.equal(raySegment({ x: 20, y: 10 }, { x: 1, y: 0 }, segment), null);
  assert.equal(raySegment({ x: 0, y: 31 }, { x: 1, y: 0 }, segment), null);
});

test("a mirror turns a beam like a round wall, without using a reflection, and the beam becomes the mirror's", () => {
  const walls = edges([{ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 1000, y: 600 }, { x: 0, y: 600 }]);
  const shooter = { id: 0, position: { x: 100, y: 300 }, radius: 20 };
  const mirror = { id: 1, position: { x: 500, y: 300 }, radius: 20, deflect: "mirror" as const };
  // Head-on: straight back, through where the shooter is, which it now hits.
  const back = traceLaser(shooter.position, { x: 1, y: 0 }, walls, [shooter, mirror], 0, 0);
  assert.equal(back.hitId, 0);
  assert.equal(back.ownerId, 1);
  assert.equal(back.reflections, 0);
  assert.deepEqual(back.legs, [{ start: 0, ownerId: 0 }, { start: 1, ownerId: 1 }]);
  assert.deepEqual(back.points.map((point) => [Math.round(point.x), Math.round(point.y)]), [[100, 300], [480, 300], [120, 300]]);

  // Off-centre: turned aside by the curve, to a tank beside the mirror, which is credited to the mirror.
  const side = { id: 2, position: { x: 500, y: 100 }, radius: 20 };
  const glance = traceLaser({ x: 100, y: 300 - 20 * Math.SQRT1_2 }, { x: 1, y: 0 }, walls, [shooter, mirror, side], 0, 0);
  assert.equal(glance.hitId, 2);
  assert.equal(glance.ownerId, 1);

  // Two mirrors facing each other cannot bounce a beam for ever.
  const left = { id: 3, position: { x: 300, y: 300 }, radius: 20, deflect: "mirror" as const };
  const endless = traceLaser({ x: 400, y: 300 }, { x: 1, y: 0 }, walls, [left, mirror], 9, 3);
  assert.equal(endless.hitId, null);
  assert.equal(endless.legs.length, MAX_MIRROR_TURNS + 1);
});
