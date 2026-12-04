import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validateConfig, type GameConfig } from "../src/config.ts";
import { isFree } from "../src/arena-collision.ts";
import { createCustomArena } from "../src/custom-arena.ts";
import { Game } from "../src/game.ts";
import { distance, type Vector } from "../src/geometry.ts";
import { DEFAULT_MAP_BOUNDARY, MAP_HEIGHT, MAP_WIDTH, mapBoundary } from "../src/map-polygons.ts";
import { CORNER_CUT_RANGES, type CornerCuts } from "../src/arena-boundary.ts";

const defaults = validateConfig(JSON.parse(readFileSync(new URL("../public/config.json", import.meta.url), "utf8")));

const rect = (x1: number, y1: number, x2: number, y2: number): Vector[] =>
  [{ x: x1, y: y1 }, { x: x2, y: y1 }, { x: x2, y: y2 }, { x: x1, y: y2 }];

function withSettings(tank: Partial<GameConfig["tank"]>, bots: Partial<GameConfig["bots"]> = {}): GameConfig {
  return { ...defaults, tank: { ...defaults.tank, ...tank }, bots: { ...defaults.bots, ...bots } };
}

let seed = 7;
const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

const obstacles = [rect(200, 150, 350, 300), rect(700, 400, 900, 560), [{ x: 500, y: 100 }, { x: 620, y: 180 }, { x: 540, y: 260 }]];

/**
 * Fills the map inside the wall except for a `size` x `size` open square against the top wall, starting at x = 500.
 * The two polygons meet along x = 500 + size below the square.
 */
function openSquare(size: number): Vector[][] {
  const [topLeft, topRight, rightTop, rightBottom, bottomRight, bottomLeft, leftBottom, leftTop] = DEFAULT_MAP_BOUNDARY;
  const top = topLeft.y;
  const right = 500 + size;
  return [
    [topLeft, { x: 500, y: top }, { x: 500, y: top + size }, { x: right, y: top + size }, { x: right, y: bottomLeft.y },
      bottomLeft, leftBottom, leftTop],
    [{ x: right, y: top }, topRight, rightTop, rightBottom, bottomRight, { x: right, y: bottomRight.y }]
  ];
}

test("a custom map becomes an arena with the editor's cut-corner wall as its outer wall", () => {
  const arena = createCustomArena({ name: "Test", polygons: obstacles }, defaults, random);
  assert.equal(arena.width, MAP_WIDTH);
  assert.equal(arena.height, MAP_HEIGHT);
  assert.deepEqual(arena.boundary, DEFAULT_MAP_BOUNDARY);
  assert.notEqual(arena.boundary, DEFAULT_MAP_BOUNDARY, "the wall is copied");
  assert.deepEqual(arena.obstacles, obstacles);
  assert.notEqual(arena.obstacles[0], obstacles[0], "obstacles are copied");
  assert.equal(arena.walls.length, 8 + 4 + 4 + 3);
});

test("a custom map's own corner cuts make its wall", () => {
  const deepest = CORNER_CUT_RANGES.map(([min, max], index) => [max, min, max, min, min, max, min, max][index]) as unknown as CornerCuts;
  const arena = createCustomArena({ name: "Deep", polygons: obstacles, cuts: deepest }, defaults, random);
  assert.deepEqual(arena.boundary, mapBoundary(deepest));
  assert.notDeepEqual(arena.boundary, DEFAULT_MAP_BOUNDARY);

  for (const point of arena.spawnPoints ?? []) {
    assert.ok(isFree(arena, point, defaults.tank.radius), "spawns are inside the map's own wall");
  }

  // A polygon inside the medium wall can reach past a wall with deeper cuts.
  const corner = [{ x: 120, y: 60 }, { x: 160, y: 60 }, { x: 160, y: 100 }];
  assert.doesNotThrow(() => createCustomArena({ name: "Medium", polygons: [corner] }, defaults, random));
  assert.throws(() => createCustomArena({ name: "Deep", polygons: [corner], cuts: deepest }, defaults, random),
    /1 polygon reaches outside the arena wall/);
});

test("maps with polygons outside the wall are rejected with a pointer to the editor", () => {
  const old = [...obstacles, rect(0, 0, 100, 100)];
  assert.throws(() => createCustomArena({ name: "Old", polygons: old }, defaults, random),
    /^Error: Map "Old" cannot be played: 1 polygon reaches outside the arena wall\. Fix it in the map editor\.$/);
});

test("one spawn point per tank, free and at least three tank radii apart", () => {
  for (const count of [0, 3, 12]) {
    const config = withSettings({}, { count });
    const arena = createCustomArena({ name: "Test", polygons: obstacles }, config, random);
    assert.equal(arena.spawnPoints?.length, count + 1);

    for (const [index, point] of (arena.spawnPoints ?? []).entries()) {
      assert.ok(isFree(arena, point, config.tank.radius), `spawn ${index} is free`);

      for (const other of (arena.spawnPoints ?? []).slice(index + 1)) {
        assert.ok(distance(point, other) >= config.tank.radius * 3);
      }
    }
  }
});

test("a game can be played on a custom arena", () => {
  const arena = createCustomArena({ name: "Test", polygons: obstacles }, defaults, random);
  const game = new Game(defaults, random, arena);
  assert.equal(game.arena, arena);
  assert.equal(game.tanks.length, defaults.bots.count + 1);

  for (let step = 0; step < 120; step++) {
    game.update(1 / 30, { forward: true, backward: false, left: step % 40 < 20, right: false, fire: true });
  }

  for (const tank of game.tanks) {
    if (tank.alive) {
      assert.ok(isFree(arena, tank.position, defaults.tank.radius - 1e-6), `${tank.name} stays in open space`);
    }
  }
});

test("maps that are not playable with the current tank size are rejected", () => {
  // A 60-unit opening connects both halves for default tanks (34 wide) but not for 40-radius tanks.
  const wall = [rect(590, 32, 610, 330), rect(590, 390, 610, 688)];
  assert.doesNotThrow(() => createCustomArena({ name: "Gap", polygons: wall }, defaults, random));
  assert.throws(() => createCustomArena({ name: "Gap", polygons: wall }, withSettings({ radius: 40 }), random),
    /^Error: Map "Gap" is not playable with the current settings\. 1 area is cut off .* smaller tank radius in Settings\.$/);
});

test("maps without room for every tank are rejected", () => {
  // A 120 x 120 open square. With 30-radius tanks, their centres fit in a 60 x 60 square whose diagonal
  // (85 units) is shorter than the 90 units two tanks must be apart, so only one tank fits.
  const walls = openSquare(120);
  assert.throws(() => createCustomArena({ name: "Tiny", polygons: walls }, withSettings({ radius: 30 }, { count: 1 }), random),
    /^Error: Map "Tiny" does not have room for 2 tanks with the current settings\. Reduce the bot count or tank radius in Settings\.$/);
  const solo = createCustomArena({ name: "Tiny", polygons: walls }, withSettings({ radius: 30 }, { count: 0 }), random);
  assert.equal(solo.spawnPoints?.length, 1);
});

test("spawn placement retries when a greedy first pick would not fit every tank", () => {
  // A 160 x 160 open square fits four 30-radius tanks only in its corners (100 apart, 90 needed). Starting from
  // the centre, greedy picks two opposite corners and then has no room; another start finds the corners.
  const walls = openSquare(160);
  const config = withSettings({ radius: 30 }, { count: 3 });
  let calls = 0;
  // First start: the centre of the open square (positions are listed row by row); later starts: the first position.
  const centreFirst = () => calls++ === 0 ? 0.5 : 0;
  const arena = createCustomArena({ name: "Corners", polygons: walls }, config, centreFirst);
  assert.equal(arena.spawnPoints?.length, 4);
  assert.ok(calls > 1, "a second start was needed");
});
