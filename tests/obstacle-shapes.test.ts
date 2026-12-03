import { test } from "node:test";
import assert from "node:assert/strict";
import { cross, distance, dot, subtract, type Vector } from "../src/geometry.ts";
import { createObstacle, isWellFormedOutline, minimalEnclosingCircle, signedArea } from "../src/obstacle-shapes.ts";
import { isSimplePolygon, reflexCount, solidity } from "./shape-helpers.ts";

function seeded(seed: number): () => number {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
}

const center = {
  x: 300,
  y: 200
};

function normalized(polygon: Vector[], radius: number): Vector[] {
  return polygon.map((vertex) => ({
    x: (vertex.x - center.x) / radius,
    y: (vertex.y - center.y) / radius
  }));
}

test("random obstacles are simple, positively wound, and well formed", () => {
  const random = seeded(4);

  for (let sample = 0; sample < 600; sample++) {
    const radius = 20 + sample % 80;
    const polygon = createObstacle(center, radius, random, 3, 12);
    assert.ok(isSimplePolygon(polygon), `sample ${sample} intersects itself`);
    assert.ok(signedArea(polygon) > 0, `sample ${sample} has the wrong winding`);
    assert.ok(isWellFormedOutline(normalized(polygon, radius), radius), `sample ${sample} breaks the outline limits`);
  }
});

test("every obstacle fits inside and touches its placement radius", () => {
  const random = seeded(5);

  for (let sample = 0; sample < 400; sample++) {
    const radius = 20 + sample;
    const polygon = createObstacle(center, radius, random, 4, 12);
    const farthest = Math.max(...polygon.map((vertex) => distance(vertex, center)));
    assert.ok(farthest <= radius * (1 + 1e-9), `sample ${sample} extends past its radius`);
    assert.ok(farthest >= radius * (1 - 1e-9), `sample ${sample} does not fill its radius`);
  }
});

test("vertex counts are spread evenly across the configured range", () => {
  const random = seeded(6);
  const counts = new Map<number, number>();
  const samples = 2700;

  for (let sample = 0; sample < samples; sample++) {
    const count = createObstacle(center, 50, random, 4, 12).length;
    assert.ok(count >= 4 && count <= 12);
    counts.set(count, (counts.get(count) ?? 0) + 1);
  }

  for (let count = 4; count <= 12; count++) {
    const share = (counts.get(count) ?? 0) / samples;
    assert.ok(Math.abs(share - 1 / 9) < 0.035, `${count} vertices appear in ${(share * 100).toFixed(1)}% of shapes`);
  }

  assert.equal(createObstacle(center, 50, random, 3, 3).length, 3);
  assert.equal(createObstacle(center, 50, random, 12, 12).length, 12);
});

test("obstacles mix convex, slightly concave, and deeply concave shapes", () => {
  const random = seeded(7);
  const outlines = new Set<string>();
  let convex = 0;
  let deep = 0;
  const samples = 1000;

  for (let sample = 0; sample < samples; sample++) {
    const polygon = createObstacle(center, 50, random, 4, 12);
    outlines.add(JSON.stringify(polygon));

    if (reflexCount(polygon) === 0) {
      convex++;
    } else if (solidity(polygon) < 0.75) {
      // Pockets and bends this deep resemble U, L, C, or hook shapes.
      deep++;
    }
  }

  assert.equal(outlines.size, samples, "outlines repeat");
  assert.ok(convex / samples > 0.2 && convex / samples < 0.6, `${convex} convex shapes`);
  assert.ok(deep / samples > 0.05, `${deep} deeply concave shapes`);
});

test("triangles, spikes, and cracks all appear", () => {
  const random = seeded(8);
  const samples = 2000;
  let triangles = 0;
  let spikes = 0;
  let cracks = 0;

  for (let sample = 0; sample < samples; sample++) {
    const polygon = createObstacle(center, 60, random, 3, 12);
    const turns = polygon.map((vertex, index) => {
      const incoming = subtract(polygon[(index + 1) % polygon.length], vertex);
      const outgoing = subtract(polygon[(index + 2) % polygon.length], polygon[(index + 1) % polygon.length]);
      return Math.atan2(cross(incoming, outgoing), dot(incoming, outgoing));
    });
    triangles += polygon.length === 3 ? 1 : 0;
    // Corners under 30 degrees count as spikes; notches opening under 30 degrees as cracks.
    spikes += turns.some((turn) => turn > Math.PI * 5 / 6) ? 1 : 0;
    cracks += turns.some((turn) => turn < -Math.PI * 5 / 6) ? 1 : 0;
  }

  assert.ok(triangles / samples > 0.05, `${triangles} triangles`);
  assert.ok(spikes / samples > 0.03, `${spikes} shapes with spikes`);
  assert.ok(cracks / samples > 0.03, `${cracks} shapes with cracks`);
});

test("a plain convex polygon is used when no random outline passes the checks", () => {
  // At a one-unit radius no outline can keep its edges two units long.
  const polygon = createObstacle(center, 1, seeded(9), 5, 5);
  assert.equal(polygon.length, 5);
  assert.equal(reflexCount(polygon), 0);
  assert.ok(signedArea(polygon) > 0);
  const farthest = Math.max(...polygon.map((vertex) => distance(vertex, center)));
  assert.ok(Math.abs(farthest - 1) < 1e-9);
});

test("outline checks allow spikes, cracks, and triangles but reject defects", () => {
  const radius = 50;
  const accepts = (outline: [number, number][]) => isWellFormedOutline(outline.map(([x, y]) => ({
    x,
    y
  })), radius);
  const square: [number, number][] = [
    [-0.7, -0.7],
    [0.7, -0.7],
    [0.7, 0.7],
    [-0.7, 0.7]
  ];
  const withTop = (inserted: [number, number][]): [number, number][] => [
    square[0],
    ...inserted,
    ...square.slice(1)
  ];
  const withRight = (inserted: [number, number][]): [number, number][] => [
    ...square.slice(0, 2),
    ...inserted,
    ...square.slice(2)
  ];
  assert.ok(accepts(square));
  assert.ok(accepts([
    [-0.7, -0.7],
    [0.7, -0.7],
    [0.7, -0.2],
    [-0.2, -0.2],
    [-0.2, 0.7],
    [-0.7, 0.7]
  ]), "an L shape");
  assert.ok(accepts([
    [-0.95, -0.3],
    [0.95, 0.1],
    [-0.9, 0.45]
  ]), "a thin triangle");
  assert.ok(accepts(withRight([
    [0.7, -0.15],
    [1.6, 0],
    [0.7, 0.15]
  ])), "a 19-degree spike");
  assert.ok(accepts(withTop([
    [-0.1, -0.7],
    [0, 0],
    [0.1, -0.7]
  ])), "a crack opening at 16 degrees");

  assert.equal(accepts(withRight([
    [0.7, -0.1],
    [2.5, 0],
    [0.7, 0.1]
  ])), false, "a 6-degree needle");
  assert.equal(accepts(withTop([
    [-0.025, -0.7],
    [-0.025, 0.2],
    [0.025, 0.2],
    [0.025, -0.7]
  ])), false, "a slot 2.5 units wide");

  // Two blocks joined by a neck; only its thickness varies.
  const blocks = (half: number): [number, number][] => [
    [-0.9, -0.4],
    [-0.3, -0.4],
    [-0.3, -half],
    [0.3, -half],
    [0.3, -0.4],
    [0.9, -0.4],
    [0.9, 0.4],
    [0.3, 0.4],
    [0.3, half],
    [-0.3, half],
    [-0.3, 0.4],
    [-0.9, 0.4]
  ];
  assert.ok(accepts(blocks(0.05)), "a neck 5 units thick");
  assert.equal(accepts(blocks(0.02)), false, "a neck 2 units thick");

  assert.equal(accepts(withTop([[0.69, -0.705]])), false, "an edge under 2 units long");
  assert.equal(accepts([
    [-1, -0.1],
    [1, -0.1],
    [1, 0.1],
    [-1, 0.1]
  ]), false, "a stick");
  // The last edge cuts across the first; area, edges, and corners are all acceptable.
  assert.equal(accepts([
    ...square,
    [0, -0.9]
  ]), false, "a self-crossing outline");
  assert.equal(accepts(square.slice(0, 2)), false);
});

test("minimal enclosing circles use two or three boundary vertices", () => {
  const square = minimalEnclosingCircle([
    {
      x: 0,
      y: 0
    },
    {
      x: 2,
      y: 0
    },
    {
      x: 2,
      y: 2
    },
    {
      x: 0,
      y: 2
    }
  ]);
  assert.deepEqual(square.center, {
    x: 1,
    y: 1
  });
  assert.ok(Math.abs(square.radius - Math.SQRT2) < 1e-12);

  // An acute triangle needs its circumcircle, which is smaller than the bounding-box circle.
  const acute = minimalEnclosingCircle([
    {
      x: -1,
      y: 0
    },
    {
      x: 1,
      y: 0
    },
    {
      x: 0,
      y: 2
    }
  ]);
  assert.ok(Math.abs(acute.center.x) < 1e-12);
  assert.ok(Math.abs(acute.center.y - 0.75) < 1e-12);
  assert.ok(Math.abs(acute.radius - 1.25) < 1e-12);

  // For an obtuse triangle and for collinear points, the longest span is the diameter.
  const obtuse = minimalEnclosingCircle([
    {
      x: 0,
      y: 0
    },
    {
      x: 4,
      y: 0
    },
    {
      x: 1,
      y: 1
    }
  ]);
  assert.deepEqual(obtuse, {
    center: {
      x: 2,
      y: 0
    },
    radius: 2
  });
  const line = minimalEnclosingCircle([
    {
      x: 0,
      y: 0
    },
    {
      x: 1,
      y: 1
    },
    {
      x: 3,
      y: 3
    }
  ]);
  assert.ok(Math.abs(line.center.x - 1.5) < 1e-12 && Math.abs(line.center.y - 1.5) < 1e-12);
  assert.ok(Math.abs(line.radius - Math.hypot(3, 3) / 2) < 1e-12);
});
