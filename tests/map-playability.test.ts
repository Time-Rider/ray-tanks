import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validateConfig } from "../src/config.ts";
import { isFree } from "../src/arena-collision.ts";
import type { Arena } from "../src/arena.ts";
import { edges, type Vector } from "../src/geometry.ts";
import { analyzePlayability, defaultSpacing, playabilityProblem } from "../src/map-playability.ts";
import { MAP_HEIGHT, MAP_WIDTH } from "../src/map-polygons.ts";

const defaults = validateConfig(JSON.parse(readFileSync(new URL("../public/config.json", import.meta.url), "utf8")));
const radius = defaults.tank.radius;

const rect = (x1: number, y1: number, x2: number, y2: number): Vector[] =>
  [{ x: x1, y: y1 }, { x: x2, y: y1 }, { x: x2, y: y2 }, { x: x1, y: y2 }];

/** A wall across the middle of the map with a vertical opening of `gap` units centred on y = 360. */
function wallWithGap(gap: number): Vector[][] {
  const top = 360 - gap / 2;
  return [rect(590, 0, 610, top), rect(590, top + gap, 610, MAP_HEIGHT)];
}

function check(polygons: Vector[][]) {
  const report = analyzePlayability(polygons, radius);
  return { report, problem: playabilityProblem(report) };
}

test("an empty map is one open area", () => {
  const { report, problem } = check([]);
  assert.equal(problem, null);
  assert.equal(report.areaSizes.length, 1);
  assert.deepEqual(report.cutOff, []);
  assert.equal(report.radius, radius);
  assert.equal(report.spacing, defaultSpacing(radius));
});

test("scattered obstacles with wide gaps keep the map playable", () => {
  const polygons = [rect(100, 100, 300, 250), rect(500, 300, 700, 500), rect(900, 80, 1000, 600)];
  assert.equal(check(polygons).problem, null);
});

test("a wall across the whole map splits it into two areas", () => {
  const { report, problem } = check([rect(590, 0, 610, MAP_HEIGHT)]);
  assert.equal(report.areaSizes.length, 2);
  assert.equal(report.cutOff.length, 1);
  assert.match(problem ?? "", /^1 area is cut off from the rest of the map/);
});

test("openings narrower than a tank block passage and wider ones connect", () => {
  const tank = radius * 2;
  assert.equal(check(wallWithGap(tank - 4)).report.areaSizes.length, 2, "narrower than a tank");
  assert.equal(check(wallWithGap(tank)).report.areaSizes.length, 2, "exactly a tank's width has no room to move");
  // The sampled check needs a small margin beyond the tank's width; the editor asks for 2 × (radius + spacing).
  const opening = 2 * (radius + defaultSpacing(radius));
  assert.equal(check(wallWithGap(opening)).problem, null);
  assert.equal(check(wallWithGap(60)).problem, null, "a corridor the game's coarse arena check would reject");
});

test("diagonal corridors of the advertised width connect", () => {
  // Two long parallel diagonal bars crossing the whole map height, 45 units apart (measured perpendicular).
  const opening = 2 * (radius + defaultSpacing(radius));
  const offset = opening * Math.SQRT2;
  const bar = (shift: number): Vector[] => [
    { x: 200 + shift, y: 0 }, { x: 240 + shift, y: 0 }, { x: 960 + shift, y: MAP_HEIGHT }, { x: 920 + shift, y: MAP_HEIGHT }
  ];
  // The corridor between the bars connects the map's top and bottom edges and splits nothing else off.
  const { report } = check([bar(0), bar(40 + offset)]);
  assert.equal(report.areaSizes.length, 3, "left of the bars, the corridor, and right of the bars are separate");
  assert.ok(report.areaSizes.every((size) => size > 100), "the corridor itself is a real area");
});

test("a corner pocket sealed against the map edges is cut off and reported with its positions", () => {
  const sealed = [[{ x: 250, y: 0 }, { x: 270, y: 0 }, { x: 270, y: 220 }, { x: 0, y: 220 }, { x: 0, y: 200 }, { x: 250, y: 200 }]];
  const { report, problem } = check(sealed);
  assert.equal(report.cutOff.length, 1);
  assert.match(problem ?? "", /1 area is cut off/);

  for (const point of report.cutOff[0]) {
    assert.ok(point.x < 250 && point.y < 200, `${point.x},${point.y} is inside the pocket`);
  }
});

test("several pockets are counted and the largest area is treated as the main map", () => {
  const pocket = (x: number): Vector[][] => [rect(x, 0, x + 10, 150), rect(x + 150, 0, x + 160, 150), rect(x + 15, 150, x + 145, 160)];
  const { report, problem } = check([...pocket(50), ...pocket(400), ...pocket(800)]);
  assert.equal(report.areaSizes.length, 4);
  assert.ok(report.areaSizes[0] > report.areaSizes[1] * 10);
  assert.match(problem ?? "", /^3 areas are cut off/);
});

test("a map with no room for a tank is not playable", () => {
  const { report, problem } = check([rect(10, 10, MAP_WIDTH - 10, MAP_HEIGHT - 10)]);
  assert.deepEqual(report.areaSizes, []);
  assert.equal(problem, "There is no open space large enough for a tank.");
});

test("free positions match the game's own collision rules", () => {
  // Compare against isFree from the game on a map with a variety of shapes.
  const polygons = [
    rect(100, 100, 260, 220),
    [{ x: 500, y: 120 }, { x: 640, y: 260 }, { x: 430, y: 330 }],
    [{ x: 800, y: 400 }, { x: 950, y: 380 }, { x: 1000, y: 520 }, { x: 880, y: 640 }, { x: 760, y: 540 }]
  ];
  const boundary = rect(0, 0, MAP_WIDTH, MAP_HEIGHT);
  const arena: Arena = {
    boundary,
    obstacles: polygons,
    width: MAP_WIDTH,
    height: MAP_HEIGHT,
    walls: [boundary, ...polygons].flatMap(edges)
  };
  const { report } = check(polygons);
  assert.equal(report.areaSizes.length, 1);

  // The checker samples the grid below; it must count exactly the positions the game considers free.
  const spacing = report.spacing;
  let free = 0;

  for (let y = spacing / 2; y < MAP_HEIGHT; y += spacing) {
    for (let x = spacing / 2; x < MAP_WIDTH; x += spacing) {
      if (isFree(arena, { x, y }, radius)) {
        free++;
      }
    }
  }

  assert.equal(report.areaSizes[0], free);
});

test("a step that would brush a polygon corner is blocked even when both positions are free", () => {
  // Walls leave a corridor exactly one sample row wide (y = 402.5). A spike in the lower wall points at the
  // midpoint between the samples at x = 302.5 and x = 307.5: both are just over `radius` from its tip, but a
  // tank sliding between them would pass 16.9 units from it.
  assert.equal(radius, 17, "the geometry below is worked out for the default tank radius");
  assert.equal(defaultSpacing(radius), 5);
  const upper = rect(0, 300, MAP_WIDTH, 384);
  const lower = (tipY: number): Vector[] => [
    { x: 0, y: 421 }, { x: 300, y: 421 }, { x: 305, y: tipY }, { x: 310, y: 421 }, { x: MAP_WIDTH, y: 421 },
    { x: MAP_WIDTH, y: 500 }, { x: 0, y: 500 }
  ];
  // Above the walls, the corridor, and below the walls.
  assert.equal(check([upper, lower(421)]).report.areaSizes.length, 3);
  // The spike splits the corridor in two.
  assert.equal(check([upper, lower(419.4)]).report.areaSizes.length, 4);
});
