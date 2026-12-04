import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  arenaBoundary, CORNER_CUT_RANGES, insideConvex, isCornerCuts, MEDIUM_CORNER_CUTS, randomCornerCuts
} from "../src/arena-boundary.ts";
import { createArena } from "../src/arena.ts";
import { validateConfig } from "../src/config.ts";

const config = validateConfig(JSON.parse(readFileSync(new URL("../public/config.json", import.meta.url), "utf8")));

function seeded(seed: number): () => number {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
}

test("random corner cuts stay within their ranges and use one random number per cut, in order", () => {
  assert.deepEqual(randomCornerCuts(() => 0), CORNER_CUT_RANGES.map(([min]) => min));
  assert.deepEqual(randomCornerCuts(() => 0.5).map((cut) => Math.round(cut * 1000) / 1000), MEDIUM_CORNER_CUTS);
  let calls = 0;
  const cuts = randomCornerCuts(() => (calls++ % 2) * 0.999);
  assert.equal(calls, 8);
  assert.equal(isCornerCuts(cuts), true);

  for (let seed = 0; seed < 50; seed++) {
    assert.equal(isCornerCuts(randomCornerCuts(seeded(seed))), true);
  }
});

test("generated arenas and editor maps share the random wall", () => {
  for (let seed = 0; seed < 5; seed++) {
    // The wall is drawn first, so it uses the generator's first eight random numbers.
    const arena = createArena(config, seeded(seed));
    assert.deepEqual(arena.boundary, arenaBoundary(config.arena.width, config.arena.height, randomCornerCuts(seeded(seed))));
  }
});

test("corner cuts are only valid as eight finite numbers within their ranges", () => {
  assert.equal(isCornerCuts(MEDIUM_CORNER_CUTS), true);
  assert.equal(isCornerCuts(CORNER_CUT_RANGES.map(([, max]) => max)), true);
  assert.equal(isCornerCuts(MEDIUM_CORNER_CUTS.slice(1)), false);
  assert.equal(isCornerCuts([0.06, ...MEDIUM_CORNER_CUTS.slice(1)]), false);
  assert.equal(isCornerCuts([Number.NaN, ...MEDIUM_CORNER_CUTS.slice(1)]), false);
  assert.equal(isCornerCuts("0.1"), false);
});

test("points are inside a convex wall when inside it or on its edge", () => {
  const wall = arenaBoundary(1200, 720, MEDIUM_CORNER_CUTS);
  assert.equal(insideConvex({ x: 600, y: 360 }, wall), true);
  assert.equal(insideConvex(wall[3], wall), true);
  assert.equal(insideConvex({ x: 10, y: 10 }, wall), false);
  assert.equal(insideConvex({ x: 600, y: 720 }, wall), false);
});
