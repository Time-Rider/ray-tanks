import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validateConfig } from "../src/config.ts";
import { edges } from "../src/geometry.ts";
import { Game } from "../src/game.ts";
import { render } from "../src/render.ts";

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
  assert.ok(calls.some((call) => call.method === "fillText" && call.args[0] === "RESPAWN 1.5s"));
  assert.equal(assignments.filter((entry) => entry.property === "lineCap" && entry.value === "round").length, 1);
});
