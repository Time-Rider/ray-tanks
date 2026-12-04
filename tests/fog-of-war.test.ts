import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validateConfig, type GameConfig } from "../src/config.ts";
import { edges } from "../src/geometry.ts";
import { Game } from "../src/game.ts";
import {
  clearnessAt, FogOfWar, MAX_FOG_SAMPLES, rasterizeClearness, RESPAWN_FADE_SECONDS, shadePixels, smoothstep,
  type ClearSource
} from "../src/game-modes/fog-of-war.ts";
import { arenaView } from "../src/game-modes/view.ts";

const defaults = validateConfig(JSON.parse(readFileSync(new URL("../public/config.json", import.meta.url), "utf8")));
const fog: GameConfig["fog"] = {
  visionRadius: 100, fadeWidth: 50, shadeOpacity: 0.5, revealSeconds: 1, revealWidth: 20, botMemorySeconds: 4
};
const boundary = [
  { x: 0, y: 0 },
  { x: 600, y: 0 },
  { x: 600, y: 400 },
  { x: 0, y: 400 }
];
const arena = {
  width: 600,
  height: 400,
  boundary,
  obstacles: [],
  walls: edges(boundary),
  spawnPoints: [{ x: 60, y: 60 }, { x: 540, y: 340 }]
};

function makeGame(settings: GameConfig["fog"] = fog): Game {
  return new Game({
    ...defaults,
    bots: { ...defaults.bots, count: 1 },
    tank: { ...defaults.tank, spawnProtectionSeconds: 0 },
    fog: settings
  }, () => 0, arena);
}

function near(actual: number, expected: number, tolerance = 1e-6): void {
  assert.ok(Math.abs(actual - expected) <= tolerance, `expected ${actual} to be within ${tolerance} of ${expected}`);
}

test("smoothstep eases from 0 to 1 and handles a zero-width edge", () => {
  assert.equal(smoothstep(10, 20, 5), 0);
  assert.equal(smoothstep(10, 20, 10), 0);
  near(smoothstep(10, 20, 15), 0.5);
  assert.equal(smoothstep(10, 20, 20), 1);
  assert.equal(smoothstep(10, 20, 99), 1);
  assert.equal(smoothstep(5, 5, 4), 0);
  assert.equal(smoothstep(5, 5, 5), 1);
});

test("clearness is full within a source's reach and fades smoothly to fog over the fade width", () => {
  const disc: ClearSource = { kind: "disc", center: { x: 0, y: 0 }, reach: 100, strength: 1 };
  assert.equal(clearnessAt({ x: 60, y: 80 }, [disc], 50), 1);
  near(clearnessAt({ x: 125, y: 0 }, [disc], 50), 0.5);
  assert.equal(clearnessAt({ x: 150, y: 0 }, [disc], 50), 0);
  assert.equal(clearnessAt({ x: 400, y: 0 }, [disc], 50), 0);
  let previous = 1;

  // No jumps: the steepest smoothstep slope is 1.5 / fade per unit.
  for (let x = 0; x <= 200; x += 0.5) {
    const value = clearnessAt({ x, y: 0 }, [disc], 50);
    assert.ok(value <= previous + 1e-12);
    assert.ok(previous - value <= 1.5 / 50 * 0.5 + 1e-9);
    previous = value;
  }
});

test("path clearness follows the nearest segment and sources combine by their clearest value", () => {
  const path: ClearSource = {
    kind: "path", points: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }], reach: 10, strength: 0.8
  };
  assert.equal(clearnessAt({ x: 50, y: 5 }, [path], 20), 0.8);
  assert.equal(clearnessAt({ x: 105, y: 50 }, [path], 20), 0.8);
  near(clearnessAt({ x: 50, y: 20 }, [path], 20), 0.4);
  assert.equal(clearnessAt({ x: 50, y: 50 }, [path], 20), 0);
  const dot: ClearSource = { kind: "path", points: [{ x: 0, y: 0 }], reach: 0, strength: 1 };
  near(clearnessAt({ x: 10, y: 0 }, [dot], 20), 0.5);
  const weak: ClearSource = { kind: "disc", center: { x: 50, y: 50 }, reach: 100, strength: 0.3 };
  assert.equal(clearnessAt({ x: 50, y: 5 }, [weak, path], 20), 0.8);
  assert.equal(clearnessAt({ x: 50, y: 50 }, [weak, path], 20), 0.3);
  assert.equal(clearnessAt({ x: 50, y: 50 }, [], 20), 0);
});

test("rasterized clearness equals the clearness at every sample", () => {
  const sources: ClearSource[] = [
    { kind: "disc", center: { x: 130, y: 90 }, reach: 60, strength: 1 },
    { kind: "disc", center: { x: -40, y: 10 }, reach: 30, strength: 0.6 },
    { kind: "disc", center: { x: 10, y: 10 }, reach: 30, strength: 0 },
    {
      kind: "path",
      points: [{ x: 10, y: 20 }, { x: 290, y: 20 }, { x: 290, y: 190 }, { x: 20, y: 150 }, { x: 200, y: 60 }],
      reach: 8,
      strength: 0.7
    },
    { kind: "path", points: [{ x: 250, y: 100 }], reach: 5, strength: 0.9 }
  ];
  const area = { x: -5, y: -5, width: 310, height: 210 };
  const grid = rasterizeClearness(area, 7, sources, 25);
  assert.equal(grid.columns, 45);
  assert.equal(grid.rows, 30);

  for (let row = 0; row < grid.rows; row++) {
    for (let column = 0; column < grid.columns; column++) {
      const point = { x: area.x + (column + 0.5) * 7, y: area.y + (row + 0.5) * 7 };
      near(grid.values[row * grid.columns + column], clearnessAt(point, sources, 25), 1e-6);
    }
  }

  // Single segments in every direction, so no other source hides a sample the band skipped.
  for (const [a, b] of [
    [{ x: 20, y: 180 }, { x: 290, y: 140 }],
    [{ x: 290, y: 140 }, { x: 20, y: 180 }],
    [{ x: 150, y: 10 }, { x: 170, y: 190 }],
    [{ x: 170, y: 190 }, { x: 150, y: 10 }],
    [{ x: 30, y: 30 }, { x: 260, y: 170 }]
  ]) {
    const segment: ClearSource[] = [{ kind: "path", points: [a, b], reach: 4, strength: 1 }];
    const single = rasterizeClearness(area, 3, segment, 10);

    for (let row = 0; row < single.rows; row++) {
      for (let column = 0; column < single.columns; column++) {
        const point = { x: area.x + (column + 0.5) * 3, y: area.y + (row + 0.5) * 3 };
        near(single.values[row * single.columns + column], clearnessAt(point, segment, 10), 1e-6);
      }
    }
  }

  const again = rasterizeClearness({ ...area, x: 0 }, 7, [], 25, grid);
  assert.equal(again, grid);
  assert.equal(again.x, 0);
  assert.ok(again.values.every((value) => value === 0));
  assert.notEqual(rasterizeClearness({ ...area, width: 400 }, 7, [], 25, grid), grid);
});

test("fog pixels are as opaque as the setting where nothing is clear and transparent where clear", () => {
  const grid = { x: 0, y: 0, cell: 1, columns: 3, rows: 1, values: new Float32Array([0, 0.5, 1]) };
  const pixels = new Uint8ClampedArray(12);
  shadePixels(grid, 0.6, pixels);
  assert.deepEqual([pixels[3], pixels[7], pixels[11]], [153, 77, 0]);
  assert.ok(pixels[0] < 20 && pixels[1] < 20 && pixels[2] < 20);
});

test("the observer is always visible, and other tanks only within the vision radius", () => {
  const game = makeGame();
  const view = new FogOfWar(game);
  const [player, bot] = game.tanks;
  assert.equal(view.tankVisibility(player), 1);
  assert.equal(view.tankVisibility(bot), 0);
  bot.position = { x: player.position.x + 90, y: player.position.y };
  assert.equal(view.tankVisibility(bot), 1);
  bot.position = { x: player.position.x + 125, y: player.position.y };
  near(view.tankVisibility(bot), 0.5);
  player.alive = false;
  assert.equal(view.tankVisibility(player), 1);
  assert.throws(() => new FogOfWar(game, 7), /no tank 7/);
});

test("a shot cuts a path through the fog that reveals the shooter and fades over the reveal time", () => {
  const game = makeGame();
  const view = new FogOfWar(game);
  const [player, bot] = game.tanks;
  game.time = 2;
  bot.cooldown = 0;
  bot.angle = Math.PI;
  assert.equal(game.fire(bot), true);
  assert.equal(view.tankVisibility(bot), 1);
  // Points along the beam are clear, far from it they are not.
  assert.equal(view.visibilityAt({ x: 300, y: 340 }), 1);
  assert.equal(view.visibilityAt({ x: 300, y: 200 }), 0);
  game.time = 2.5;
  near(view.tankVisibility(bot), 0.5);
  game.time = 2.99;
  assert.ok(view.tankVisibility(bot) > 0 && view.tankVisibility(bot) < 0.01);
  game.time = 3;
  assert.equal(view.tankVisibility(bot), 0);
  assert.equal(view.sources().length, 1);
  assert.equal(view.tankVisibility(player), 1);
});

test("the vision fades out where the observer died and in where they respawn", () => {
  const game = makeGame();
  const view = new FogOfWar(game);
  const [player, bot] = game.tanks;
  const deathSpot = { ...player.position };
  bot.position = { x: deathSpot.x + 50, y: deathSpot.y };
  game.time = 4;
  assert.equal(view.tankVisibility(bot), 1);
  player.alive = false;
  game.time = 5;
  assert.equal(view.tankVisibility(bot), 1);
  // Respawn far away.
  player.alive = true;
  player.position = { x: 300, y: 300 };
  player.spawnedAt = 5;
  assert.equal(view.tankVisibility(bot), 1);
  assert.equal(view.visibilityAt({ x: 300, y: 300 }), 0);
  game.time = 5 + RESPAWN_FADE_SECONDS / 2;
  near(view.tankVisibility(bot), 0.5);
  near(view.visibilityAt({ x: 300, y: 300 }), 0.5);
  game.time = 5 + RESPAWN_FADE_SECONDS;
  assert.equal(view.tankVisibility(bot), 0);
  assert.equal(view.visibilityAt({ x: 300, y: 300 }), 1);
  assert.equal(view.sources().length, 1);
});

test("a disposed fog stops listening for shots", () => {
  const game = makeGame();
  const view = new FogOfWar(game);
  view.dispose();
  const bot = game.tanks[1];
  bot.cooldown = 0;
  game.fire(bot);
  assert.equal(view.tankVisibility(bot), 0);
});

test("the fog is drawn as a smoothed image covering the view, and reused until the game time changes", () => {
  const game = makeGame();
  const images: { width: number; height: number; data: Uint8ClampedArray }[] = [];
  const layerCalls: string[] = [];
  const layer = {
    width: 0,
    height: 0,
    getContext: () => ({
      createImageData(width: number, height: number) {
        const image = { width, height, data: new Uint8ClampedArray(width * height * 4) };
        images.push(image);
        return image;
      },
      putImageData: () => layerCalls.push("put")
    })
  };
  let created = 0;
  const view = new FogOfWar(game, 0, () => {
    created++;
    return layer as unknown as HTMLCanvasElement;
  });
  const draws: { args: unknown[]; smoothing: unknown; quality: unknown }[] = [];
  const ctx = {
    imageSmoothingEnabled: false,
    imageSmoothingQuality: "low",
    save() {},
    restore() {},
    drawImage(...args: unknown[]) {
      draws.push({ args, smoothing: this.imageSmoothingEnabled, quality: this.imageSmoothingQuality });
    }
  };
  const screen = arenaView(arena, 1200, 800);
  view.drawShade(ctx as unknown as CanvasRenderingContext2D, screen);
  assert.equal(created, 1);
  assert.equal(images.length, 1);
  assert.ok(layer.width * layer.height <= MAX_FOG_SAMPLES * 1.1);
  assert.ok(layer.width >= 10 && layer.height >= 10);
  const [source, x, y, width, height] = draws[0].args as [unknown, number, number, number, number];
  assert.equal(source, layer);
  assert.equal(draws[0].smoothing, true);
  assert.equal(draws[0].quality, "high");
  // The image reaches past the view on every side, so its smoothed edges stay out of sight.
  assert.ok(x < 0 && y < 0 && x + width > 600 && y + height > 400);
  // Far from the player the fog is as opaque as the setting; at the player it is clear.
  const data = images[0].data;
  const alphaAt = (px: number, py: number) => {
    const column = Math.floor((px - x) / (width / layer.width));
    const row = Math.floor((py - y) / (height / layer.height));
    return data[(row * layer.width + column) * 4 + 3];
  };
  assert.equal(alphaAt(500, 300), Math.round(255 * fog.shadeOpacity));
  assert.equal(alphaAt(game.tanks[0].position.x, game.tanks[0].position.y), 0);

  view.drawShade(ctx as unknown as CanvasRenderingContext2D, screen);
  assert.deepEqual(layerCalls, ["put"]);
  assert.equal(draws.length, 2);
  game.time = 1;
  view.drawShade(ctx as unknown as CanvasRenderingContext2D, screen);
  assert.deepEqual(layerCalls, ["put", "put"]);
  assert.equal(images.length, 1);
  assert.equal(created, 1);
  // A small view samples more finely, but never finer than two screen pixels.
  view.drawShade(ctx as unknown as CanvasRenderingContext2D, arenaView(arena, 60, 40));
  assert.ok(layer.width <= 60 / 2 + 2);
  assert.equal(images.length, 2);
});

test("drawing the fog reports a canvas without a 2D context", () => {
  const view = new FogOfWar(makeGame(), 0, () => ({ getContext: () => null }) as unknown as HTMLCanvasElement);
  assert.throws(() => view.drawShade({} as CanvasRenderingContext2D, arenaView(arena, 600, 400)),
    /does not support the canvas renderer/);
});

test("fog samples stay fixed to the world as the view moves, and cover the whole view", () => {
  const game = makeGame();
  const puts: number[] = [];
  const layer = {
    width: 0,
    height: 0,
    getContext: () => ({
      createImageData: (width: number, height: number) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }),
      putImageData: () => puts.push(1)
    })
  };
  const view = new FogOfWar(game, 0, () => layer as unknown as HTMLCanvasElement);
  const draws: number[][] = [];
  const ctx = { save() {}, restore() {}, drawImage: (...args: unknown[]) => draws.push(args.slice(1) as number[]) };
  const at = (x: number) => ({ world: { x, y: 33.3, width: 300, height: 200 }, screen: { x: 0, y: 0, width: 600, height: 400 } });

  for (const x of [10, 10.7, 12.9]) {
    view.drawShade(ctx as unknown as CanvasRenderingContext2D, at(x));
  }

  // A moved view is sampled again, on the same grid.
  assert.equal(puts.length, 3);
  const cell = draws[0][2] / layer.width;

  for (const [index, [x, y, width, height]] of draws.entries()) {
    const world = at([10, 10.7, 12.9][index]).world;
    near(x / cell, Math.round(x / cell));
    near(y / cell, Math.round(y / cell));
    assert.ok(x < world.x && y < world.y);
    assert.ok(x + width > world.x + world.width && y + height > world.y + world.height);
  }
});
