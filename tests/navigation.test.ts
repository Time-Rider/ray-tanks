import { test } from "node:test";
import assert from "node:assert/strict";
import { edges, type Vector } from "../src/geometry.ts";
import { findPath, isPathClear } from "../src/navigation.ts";
import { pathClearsWalls } from "../src/arena-collision.ts";
import type { Arena } from "../src/arena.ts";

const boundary = [
  {
    x: 0,
    y: 0
  },
  {
    x: 300,
    y: 0
  },
  {
    x: 300,
    y: 200
  },
  {
    x: 0,
    y: 200
  }
];
const obstacle = [
  {
    x: 140,
    y: 60
  },
  {
    x: 160,
    y: 60
  },
  {
    x: 160,
    y: 140
  },
  {
    x: 140,
    y: 140
  }
];

function makeArena(obstacles: Vector[][]): Arena {
  return {
    width: 300,
    height: 200,
    boundary,
    obstacles,
    walls: [
      boundary,
      ...obstacles
    ].flatMap(edges)
  };
}

test("returns a direct route through unobstructed space", () => {
  const arena = makeArena([obstacle]);
  const start = {
    x: 50,
    y: 30
  };
  const goal = {
    x: 250,
    y: 30
  };
  assert.deepEqual(findPath(arena, start, goal, 10), [goal]);
});

test("finds a route around an obstacle with clearance for the tank", () => {
  const arena = makeArena([obstacle]);
  const start = {
    x: 50,
    y: 100
  };
  const goal = {
    x: 250,
    y: 100
  };
  assert.equal(isPathClear(arena, start, goal, 10), false);
  const path = findPath(arena, start, goal, 10);
  assert.ok(path);
  assert.ok(path.length > 1);
  assert.deepEqual(path.at(-1), goal);
  let previous = start;

  for (const point of path) {
    assert.ok(isPathClear(arena, previous, point, 10));
    previous = point;
  }
});

test("rejects routes that cross thin walls or clip obstacle corners", () => {
  const arena = makeArena([obstacle]);
  assert.equal(isPathClear(arena, {
    x: 50,
    y: 55
  }, {
    x: 250,
    y: 55
  }, 10), false);
  assert.equal(isPathClear(arena, {
    x: 50,
    y: 40
  }, {
    x: 250,
    y: 40
  }, 10), true);
});

test("returns no route when the obstacle divides the arena", () => {
  const barrier = [
    {
      x: 140,
      y: 0
    },
    {
      x: 160,
      y: 0
    },
    {
      x: 160,
      y: 200
    },
    {
      x: 140,
      y: 200
    }
  ];
  const arena = makeArena([barrier]);
  assert.equal(findPath(arena, {
    x: 50,
    y: 100
  }, {
    x: 250,
    y: 100
  }, 10), null);
});

test("rejects starts or destinations inside obstacles", () => {
  const arena = makeArena([obstacle]);
  assert.equal(findPath(arena, {
    x: 150,
    y: 100
  }, {
    x: 250,
    y: 100
  }, 10), null);
  assert.equal(findPath(arena, {
    x: 50,
    y: 100
  }, {
    x: 150,
    y: 100
  }, 10), null);
});

test("a route is unobstructed in both directions around a polygon", () => {
  const arena = makeArena([obstacle]);
  const start = { x: 50, y: 30 };
  const goal = { x: 250, y: 30 };
  assert.equal(isPathClear(arena, start, goal, 10), true);
  assert.equal(isPathClear(arena, goal, start, 10), true);
  assert.deepEqual(findPath(arena, start, goal, 10), [goal]);
  assert.deepEqual(findPath(arena, goal, start, 10), [start]);
});

test("crossing the obstacle is blocked regardless of travel direction", () => {
  const arena = makeArena([obstacle]);
  const left = { x: 50, y: 100 };
  const right = { x: 250, y: 100 };
  assert.equal(isPathClear(arena, left, right, 10), false);
  assert.equal(isPathClear(arena, right, left, 10), false);

  for (const [start, goal] of [[left, right], [right, left]]) {
    const path = findPath(arena, start, goal, 10);
    assert.ok(path);
    assert.deepEqual(path.at(-1), goal);
    let previous = start;

    for (const point of path) {
      assert.equal(isPathClear(arena, previous, point, 10), true);
      previous = point;
    }
  }
});

test("stationary routes require a valid tank position", () => {
  const arena = makeArena([obstacle]);
  const free = { x: 50, y: 100 };
  const inside = { x: 150, y: 100 };
  const outside = { x: -10, y: 100 };
  assert.deepEqual(findPath(arena, free, free, 10), [free]);
  assert.equal(findPath(arena, inside, inside, 10), null);
  assert.equal(findPath(arena, outside, outside, 10), null);
});

test("tank radius determines whether a route can pass close to an obstacle", () => {
  const arena = makeArena([obstacle]);
  const start = { x: 50, y: 50 };
  const goal = { x: 250, y: 50 };
  assert.equal(isPathClear(arena, start, goal, 5), true);
  assert.equal(isPathClear(arena, start, goal, 15), false);
  const path = findPath(arena, start, goal, 15);
  assert.ok(path);
  assert.ok(path.length > 1);
  assert.deepEqual(path.at(-1), goal);
});

test("routes along the line of a wall respect the tank radius", () => {
  const arena = makeArena([obstacle]);
  const start = { x: 100, y: 60 };
  assert.equal(pathClearsWalls(arena, start, { x: 135, y: 60 }, 4), true);
  assert.equal(pathClearsWalls(arena, start, { x: 135, y: 60 }, 6), false);
  assert.equal(pathClearsWalls(arena, start, { x: 150, y: 60 }, 1), false);
  assert.equal(pathClearsWalls(arena, { x: 20, y: 60 }, { x: 60, y: 60 }, 10), true);
});
