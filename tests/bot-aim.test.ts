import { test } from "node:test";
import assert from "node:assert/strict";
import { findBotShot } from "../src/bot-aim.ts";
import { edges } from "../src/geometry.ts";
import { traceLaser } from "../src/laser.ts";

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
const walls = [
  boundary,
  obstacle
].flatMap(edges);
const origin = {
  x: 50,
  y: 100
};
const target = {
  id: 1,
  position: {
    x: 250,
    y: 100
  },
  radius: 10
};

test("aims directly at an unobstructed opponent", () => {
  const near = {
    id: 2,
    position: {
      x: 100,
      y: 100
    },
    radius: 10
  };
  const shot = findBotShot(origin, 0, [
    target,
    near
  ], walls, 3);
  assert.ok(shot);
  assert.equal(shot.targetId, near.id);
  assert.equal(shot.reflections, 0);
  assert.equal(traceLaser(origin, shot.direction, walls, [
    target,
    near
  ], 0, 3).hitId, near.id);
});

test("finds a single-bounce shot when an obstacle blocks the direct path", () => {
  const shot = findBotShot(origin, 0, [target], walls, 3);
  assert.ok(shot);
  assert.equal(shot.targetId, target.id);
  assert.equal(shot.reflections, 1);
  const trace = traceLaser(origin, shot.direction, walls, [target], 0, 3);
  assert.equal(trace.hitId, target.id);
  assert.equal(trace.reflections, 1);
});

test("does not invent a bounce when reflections are disabled", () => {
  assert.equal(findBotShot(origin, 0, [target], walls, 0), null);
});

test("does not aim at the shooter or a missing target", () => {
  assert.equal(findBotShot(origin, 0, [{
    id: 0,
    position: origin,
    radius: 10
  }], walls, 3), null);
  assert.equal(findBotShot(origin, 0, [], walls, 3), null);
});
