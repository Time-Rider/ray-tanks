import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validateConfig } from "../src/config.ts";
import { edges } from "../src/geometry.ts";
import { Game } from "../src/game.ts";
import { ArenaLayer, MAX_LAYER_PIXELS, render, renderDisplay, renderScene } from "../src/render.ts";
import { arenaView, type View } from "../src/game-modes/view.ts";
import { fakeCanvas, recordingContext } from "./canvas-helpers.ts";

const config = validateConfig(JSON.parse(readFileSync(new URL("../public/config.json", import.meta.url), "utf8")));
const boundary = [
  { x: 0, y: 0 },
  { x: 600, y: 0 },
  { x: 600, y: 400 },
  { x: 0, y: 400 }
];
const obstacle = [
  { x: 280, y: 100 },
  { x: 320, y: 130 },
  { x: 300, y: 300 },
  { x: 270, y: 270 }
];
const arena = {
  width: 600,
  height: 400,
  boundary,
  obstacles: [obstacle],
  walls: [boundary, obstacle].flatMap(edges),
  spawnPoints: [{ x: 100, y: 60 }, { x: 200, y: 60 }]
};

function makeGame(): Game {
  return new Game({ ...config, bots: { ...config.bots, count: 1 } }, () => 0, arena);
}

test("render reports an unavailable canvas context", () => {
  const canvas = new Proxy({} as HTMLCanvasElement, {
    get(_target, property) {
      if (property === "getContext") {
        return () => null;
      }

      throw new Error(`Unexpected canvas property: ${String(property)}`);
    }
  });
  assert.throws(() => render(canvas, makeGame()), /does not support the canvas renderer/);
});

test("render scales the canvas and draws beams, living tanks, and respawn labels", () => {
  const calls: { method: string; args: unknown[] }[] = [];
  const assignments: { property: string | symbol; value: unknown }[] = [];
  const context = new Proxy({} as CanvasRenderingContext2D, {
    get(_target, property) {
      if (property === "createRadialGradient") {
        return () => ({ addColorStop: () => {} });
      }

      return (...args: unknown[]) => {
        calls.push({ method: String(property), args });
      };
    },
    set(target, property, value) {
      assignments.push({ property, value });
      return Reflect.set(target, property, value);
    }
  });
  const canvas = new Proxy({} as HTMLCanvasElement, {
    get(target, property) {
      if (property === "clientWidth") {
        return 300;
      }

      if (property === "getContext") {
        return () => context;
      }

      return Reflect.get(target, property);
    }
  });
  canvas.width = 0;
  canvas.height = 0;
  const game = makeGame();
  game.tanks[1].alive = false;
  game.tanks[1].respawnIn = 1.5;
  game.beams = [
    { points: [{ x: 5, y: 5 }], color: "red", life: 0.1, duration: 0.3 },
    { points: [{ x: 10, y: 10 }, { x: 20, y: 20 }], color: "blue", life: 0.1, duration: 0.3 }
  ];
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", {
    value: { devicePixelRatio: 2 },
    configurable: true
  });

  try {
    render(canvas, game);
  } finally {
    if (previousWindow) {
      Object.defineProperty(globalThis, "window", previousWindow);
    } else {
      Reflect.deleteProperty(globalThis, "window");
    }
  }

  assert.equal(canvas.width, 600);
  assert.equal(canvas.height, 400);
  assert.ok(calls.some((call) => call.method === "setTransform" && call.args[0] === 1 && call.args[3] === 1));
  assert.ok(calls.some((call) => call.method === "fillText" && call.args[0] === "▾ YOU"));
  // The destroyed tank shows how far its respawn has come as a bar, not digits: 1.5 of 2.5 seconds to go.
  assert.ok(calls.some((call) => call.method === "fillText" && call.args[0] === "RESPAWN"));
  assert.ok(!calls.some((call) => call.method === "fillText" && /\d/.test(String(call.args[0]))));
  const bot = game.tanks[1];
  const bars = calls.filter((call) => call.method === "fillRect" && call.args[1] === bot.position.y + 4 - 2);
  assert.deepEqual(bars.map((call) => call.args), [
    [bot.position.x - 20, bot.position.y + 2, 40, 4],
    [bot.position.x - 20, bot.position.y + 2, 40 * (1 - 1.5 / 2.5), 4]
  ]);
  assert.equal(assignments.filter((entry) => entry.property === "lineCap" && entry.value === "round").length, 1);
});

/** Runs `body` with a stand-in `window` (and `document`, if given), as in a browser. */
function inBrowser(globals: { document?: unknown }, body: () => void): void {
  const previous = ["window", "document"].map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
  Object.defineProperty(globalThis, "window", { value: { devicePixelRatio: 1 }, configurable: true });

  if (globals.document) {
    Object.defineProperty(globalThis, "document", { value: globals.document, configurable: true });
  }

  try {
    body();
  } finally {
    for (const [name, descriptor] of previous) {
      if (descriptor) {
        Object.defineProperty(globalThis, name, descriptor);
      } else {
        Reflect.deleteProperty(globalThis, name);
      }
    }
  }
}

/** Grid lines and wall outlines are drawn with lineTo; tanks are not, so these count the arena drawn directly. */
function lineCount(calls: { method: string }[]): number {
  return calls.filter((call) => call.method === "lineTo").length;
}

/** A view of the whole arena at `zoom` canvas pixels per arena unit. */
function wholeArena(zoom: number): View {
  return arenaView(arena, arena.width * zoom, arena.height * zoom);
}

test("an arena layer draws the arena once and copies it onto each frame until the arena or zoom changes", () => {
  const game = makeGame();
  const layerContext = recordingContext();
  const { canvas, sizes } = fakeCanvas(layerContext.context);
  const layer = new ArenaLayer(() => canvas);
  const frames = [1, 2].map(() => {
    const frame = recordingContext();
    renderScene(frame.context, game, wholeArena(1), undefined, layer);
    return frame.calls;
  });

  // Drawn once, with a 48-pixel margin, then copied on whole pixels so the copy is exact.
  assert.deepEqual(sizes, [[696, 496]]);
  assert.deepEqual(layerContext.calls[0], { method: "fillRect", args: [0, 0, 696, 496], fillStyle: "#0a121d", strokeStyle: "" });
  assert.ok(layerContext.calls.some((call) => call.method === "setTransform" && call.args.join() === "1,0,0,1,48,48"));
  const drawnLines = lineCount(layerContext.calls);
  assert.ok(drawnLines > 0);

  for (const calls of frames) {
    const copies = calls.filter((call) => call.method === "drawImage");
    assert.deepEqual(copies.map((call) => call.args), [[canvas, -48, -48]]);
    // Only tanks are drawn on the frame itself: no grid or walls.
    assert.equal(lineCount(calls), 0);
    assert.ok(calls.some((call) => call.method === "fillText" && call.args[0] === "▾ YOU"));
  }

  // Another zoom or another arena redraws the layer.
  renderScene(recordingContext().context, game, wholeArena(2), undefined, layer);
  assert.deepEqual(sizes, [[696, 496], [1296, 896]]);
  renderScene(recordingContext().context, new Game(game.config, () => 0, { ...arena }), wholeArena(2), undefined, layer);
  assert.equal(sizes.length, 3);
  assert.equal(lineCount(layerContext.calls), drawnLines * 3);
});

test("a camera's view copies the arena from the layer at the camera's position, over the background", () => {
  const game = makeGame();
  const { canvas } = fakeCanvas();
  const layer = new ArenaLayer(() => canvas);
  const frame = recordingContext();
  const view: View = { world: { x: -10.25, y: 30, width: 200, height: 100 }, screen: { x: 5, y: 0, width: 400, height: 200 } };
  renderScene(frame.context, game, view, undefined, layer);
  const background = frame.calls.find((call) => call.method === "fillRect");
  assert.deepEqual(background?.args, [5, 0, 400, 200]);
  assert.equal(background?.fillStyle, "#0a121d");
  // The arena's corner is 10.25 units right of the view's edge at 2 pixels per unit: 5 + 20.5 pixels.
  assert.deepEqual(frame.calls.find((call) => call.method === "drawImage")?.args, [canvas, 5 + 20.5 - 48, -60 - 48]);
});

test("without a canvas for the layer, or if it would be too large, the arena is drawn directly", () => {
  const game = makeGame();
  const direct = recordingContext();
  renderScene(direct.context, game, wholeArena(1));
  const arenaLines = lineCount(direct.calls);
  assert.ok(arenaLines > 0);

  const noCanvas = recordingContext();
  renderScene(noCanvas.context, game, wholeArena(1), undefined, new ArenaLayer(() => null));
  assert.equal(lineCount(noCanvas.calls), arenaLines);
  assert.ok(!noCanvas.calls.some((call) => call.method === "drawImage"));

  // At 9 pixels per unit this arena's layer would be 5496 × 3696 pixels, more than a browser may allow.
  assert.ok(5496 * 3696 > MAX_LAYER_PIXELS);
  let created = 0;
  const huge = recordingContext();
  renderScene(huge.context, game, wholeArena(9), undefined, new ArenaLayer(() => {
    created++;
    return fakeCanvas().canvas;
  }));
  assert.equal(created, 0);
  assert.ok(lineCount(huge.calls) > 0);
  assert.ok(!huge.calls.some((call) => call.method === "drawImage"));
});

test("each canvas keeps one arena layer, for the whole arena and for a mode's display alike", () => {
  const game = makeGame();
  const made: HTMLCanvasElement[] = [];
  const document = {
    createElement(tag: string) {
      assert.equal(tag, "canvas");
      const { canvas } = fakeCanvas();
      made.push(canvas);
      return canvas;
    }
  };
  const screen = (width: number) => {
    const frame = recordingContext();
    const target = { clientWidth: width, width: 0, height: 0, style: {}, getContext: () => frame.context };
    return { canvas: target as unknown as HTMLCanvasElement, frame };
  };
  const first = screen(600);
  const second = screen(300);
  const layers: (ArenaLayer | undefined)[] = [];
  const display = { draw: (_ctx: CanvasRenderingContext2D, _width: number, _height: number, layer?: ArenaLayer) => layers.push(layer) };

  inBrowser({ document }, () => {
    render(first.canvas, game);
    render(first.canvas, game);
    render(second.canvas, game);
    renderDisplay(first.canvas, game, display);
    renderDisplay(first.canvas, game, display);
  });

  assert.equal(made.length, 2);
  assert.equal(first.frame.calls.filter((call) => call.method === "drawImage" && call.args[0] === made[0]).length, 2);
  assert.equal(second.frame.calls.filter((call) => call.method === "drawImage" && call.args[0] === made[1]).length, 1);
  assert.ok(layers[0] instanceof ArenaLayer);
  assert.equal(layers[1], layers[0]);
});

test("the player's tank shows its reload as a bar beneath it in its color, until the laser is ready", () => {
  const game = makeGame();
  const [player, bot] = game.tanks;
  player.cooldown = game.config.laser.cooldownSeconds / 4;
  bot.cooldown = game.config.laser.cooldownSeconds / 2;
  const frame = recordingContext();
  renderScene(frame.context, game, wholeArena(1));
  const bars = frame.calls.filter((call) => call.method === "fillRect" && call.args[3] === 3.5);
  // The track, then three quarters filled; only the player's tank has one.
  const top = player.position.y + 20 + 8 - 1.75;
  assert.deepEqual(bars.map((call) => call.args), [
    [player.position.x - 16, top, 32, 3.5],
    [player.position.x - 16, top, 32 * 0.75, 3.5]
  ]);
  assert.deepEqual(bars.map((call) => call.fillStyle), [player.color, player.color]);

  player.cooldown = 0;
  const ready = recordingContext();
  renderScene(ready.context, game, wholeArena(1));
  assert.ok(!ready.calls.some((call) => call.method === "fillRect" && call.args[3] === 3.5));
});
