import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validateConfig } from "../src/config.ts";
import { edges } from "../src/geometry.ts";
import { Game } from "../src/game.ts";
import {
  KILL_SECONDS, Minimap, minimapRect, RADAR_PERIOD, RADAR_RANGE, sweepAngle, sweptBy, type MinimapContact,
  type MinimapState
} from "../src/game-modes/minimaps.ts";
import { fakeCanvas, recordingContext as recordingCanvasContext } from "./canvas-helpers.ts";

const defaults = validateConfig(JSON.parse(readFileSync(new URL("../public/config.json", import.meta.url), "utf8")));
const outline = [{ x: 0, y: 0 }, { x: 1200, y: 0 }, { x: 1200, y: 720 }, { x: 0, y: 720 }];
const block = [{ x: 700, y: 300 }, { x: 760, y: 300 }, { x: 760, y: 360 }, { x: 700, y: 360 }];
const arena = {
  width: 1200, height: 720, boundary: outline, obstacles: [block], walls: [outline, block].flatMap(edges),
  // With Math.random at 0.5 the player takes the second spawn point and the bot the first.
  spawnPoints: [{ x: 900, y: 200 }, { x: 300, y: 360 }]
};

function near(actual: number, expected: number, tolerance = 1e-9): void {
  assert.ok(Math.abs(actual - expected) <= tolerance, `expected ${actual} to be within ${tolerance} of ${expected}`);
}

function makeGame(): Game {
  const game = new Game({ ...defaults, bots: { ...defaults.bots, count: 1 } }, () => 0.5, arena);
  assert.deepEqual(game.tanks.map((tank) => tank.position), [{ x: 300, y: 360 }, { x: 900, y: 200 }]);
  return game;
}

/** A canvas context that records each call with the styles in effect when it was made. */
function recordingContext() {
  const calls: { method: string; args: unknown[]; fillStyle: unknown; strokeStyle: unknown; alpha: number }[] = [];
  const state: Record<string | symbol, unknown> = { globalAlpha: 1, fillStyle: "", strokeStyle: "" };
  const context = new Proxy({} as CanvasRenderingContext2D, {
    get(_target, property) {
      if (property === "createRadialGradient") {
        return (...args: unknown[]) => {
          calls.push({ method: String(property), args, fillStyle: "", strokeStyle: "", alpha: 1 });
          return { addColorStop: () => {} };
        };
      }

      if (property in state) {
        return state[property];
      }

      return (...args: unknown[]) => {
        calls.push({
          method: String(property), args, fillStyle: state.fillStyle, strokeStyle: state.strokeStyle,
          alpha: Number(state.globalAlpha)
        });
      };
    },
    set(_target, property, value) {
      state[property] = value;
      return true;
    }
  });
  return { calls, context };
}

function stateFor(game: Game, contacts: MinimapContact[] = []): MinimapState {
  return {
    game,
    center: game.tanks[0].position,
    viewRadius: 160,
    outline: { x: 100, y: 100, width: 200, height: 120 },
    contacts,
    kills: []
  };
}

/** The calls that drew the radar: those before the tiny map beneath it clips to its rectangle. */
function radarOnly<T extends { method: string }>(calls: T[]): T[] {
  const map = calls.findIndex((call) => call.method === "rect");
  return map < 0 ? calls : calls.slice(0, map);
}

const rect = { x: 10, y: 20, width: 300, height: 180 };

test("the sweep turns clockwise from north once per period, and sweeps the arc it passed", () => {
  near(sweepAngle(0), -Math.PI / 2);
  near(sweepAngle(RADAR_PERIOD / 4), 0);
  near(sweepAngle(RADAR_PERIOD * 1.5), Math.PI / 2);
  assert.equal(sweptBy(0, 1, 0.5), true);
  assert.equal(sweptBy(0, 1, 0), false);
  assert.equal(sweptBy(0, 1, 1), true);
  assert.equal(sweptBy(0, 1, 1.5), false);
  // Across the wrap from just below a full turn to just above zero.
  assert.equal(sweptBy(6, 0.2, 0.1), true);
  assert.equal(sweptBy(6, 0.2, -0.2), true);
  assert.equal(sweptBy(6, 0.2, 3), false);
});

test("radar blips appear only when the sweep passes an enemy in range, and fade over one turn", () => {
  const game = makeGame();
  const [player, bot] = game.tanks;
  const radar = new Minimap();
  const blips = () => {
    const { calls, context } = recordingContext();
    radar.draw(context, { x: 0, y: 0, width: 200, height: 200 }, 10, stateFor(game));
    return radarOnly(calls).filter((call) => call.method === "fill" && call.fillStyle === bot.color);
  };
  // The bot is up and to the right of the player: bearing about -15 degrees, within three view radii.
  bot.position = { x: player.position.x + 300, y: player.position.y - 80 };
  assert.ok(Math.hypot(300, 80) < 160 * RADAR_RANGE);
  game.time = 0;
  assert.equal(blips().length, 0);
  // A tenth of a turn: the sweep has passed north to about -54 degrees, short of the bot.
  game.time = RADAR_PERIOD * 0.1;
  assert.equal(blips().length, 0);
  // A quarter turn: the sweep is east, past the bot.
  game.time = RADAR_PERIOD * 0.25;
  const [fresh] = blips();
  assert.equal(fresh.alpha, 1);
  // The blip stays where the bot was and fades as the sweep turns, even though the bot moved.
  // Its new bearing is just past west, which the sweep reaches a little after three quarters of a turn.
  bot.position = { x: player.position.x - 300, y: player.position.y - 20 };
  game.time = RADAR_PERIOD * 0.75;
  const [faded] = blips();
  near(faded.alpha, 0.5);
  game.time = RADAR_PERIOD * 0.77;
  assert.equal(blips()[0].alpha, 1);

  // Out of range, the bot is never picked up; a frame more than a turn later sweeps everything else.
  bot.position = { x: player.position.x + 160 * RADAR_RANGE + 10, y: player.position.y };
  game.time = RADAR_PERIOD * 2;
  assert.equal(blips().length, 0);
  bot.position = { x: player.position.x + 100, y: player.position.y };
  game.time = RADAR_PERIOD * 3.5;
  assert.equal(blips()[0].alpha, 1);
  // A destroyed bot leaves only its fading blip.
  bot.alive = false;
  game.time = RADAR_PERIOD * 4.6;
  assert.equal(blips().length, 0);
});

const square = { x: 0, y: 0, width: 300, height: 300 };

test("the radar shows nearby terrain, veiled from the inner ring outward", () => {
  const game = makeGame();
  const { calls, context } = recordingContext();
  new Minimap().draw(context, square, 10, stateFor(game));
  // Obstacles are drawn in arena units around the radar's center, scaled to its reach.
  const scale = calls.find((call) => call.method === "scale")?.args as number[];
  near(scale[0], 150 / (160 * RADAR_RANGE));
  assert.ok(calls.some((call) => call.method === "moveTo" && call.args[0] === 700 && call.args[1] === 300));
  // The veil is clear inside the first ring (50 pixels) and complete from the second (100 pixels).
  const veil = calls.find((call) => call.method === "createRadialGradient");
  assert.deepEqual(veil?.args, [150, 150, 50, 150, 150, 100]);
  const obstacle = calls.findIndex((call) => call.method === "moveTo" && call.args[0] === 700);
  assert.ok(obstacle < calls.indexOf(veil!));
});

test("enemies the player knows of beyond the radar's reach are marked on its rim", () => {
  const game = makeGame();
  const center = game.tanks[0].position;
  const far: MinimapContact = { id: 1, color: "orange", position: { x: center.x + 1000, y: center.y }, visible: false, strength: 0.5 };
  const close: MinimapContact = { id: 2, color: "violet", position: { x: center.x + 100, y: center.y }, visible: true, strength: 1 };
  const { calls, context } = recordingContext();
  new Minimap().draw(context, square, 10, stateFor(game, [far, close]));
  const radar = radarOnly(calls);
  const marker = radar.find((call) => call.method === "fill" && call.fillStyle === "orange");
  assert.equal(marker?.alpha, 0.5);
  // Just inside the rim, due east.
  const translate = radar.filter((call) => call.method === "translate").at(-1)?.args as number[];
  near(translate[0], 150 + 150 - 4.5);
  near(translate[1], 150);
  assert.ok(!radar.some((call) => call.fillStyle === "violet"));
});

test("a kill makes the radar's rim glow in the destroyed tank's color, with a cross where it was", () => {
  const game = makeGame();
  const center = game.tanks[0].position;
  game.time = 10;
  const kill = { name: "NOVA", color: "orange", position: { x: center.x + 240, y: center.y }, time: 10 - KILL_SECONDS / 2 };
  const { calls, context } = recordingContext();
  new Minimap().draw(context, square, 10, { ...stateFor(game), kills: [kill] });
  const glow = calls.find((call) => call.method === "stroke" && call.strokeStyle === "orange" && call.args.length === 0 &&
    calls[calls.indexOf(call) - 1].method === "arc");
  near(glow?.alpha ?? 0, 0.5);
  // The cross is halfway out, where the kill was: 240 of the radar's 480 units.
  const cross = calls.find((call) => call.method === "moveTo" && call.strokeStyle === "orange");
  near(Number(cross?.args[0]), 150 + 75 - 4.5);
  assert.ok(calls.some((call) => call.method === "fillText" && call.args[0] === "✕ NOVA"));

  game.time = 10 + KILL_SECONDS;
  const later = recordingContext();
  new Minimap().draw(later.context, square, 10, { ...stateFor(game), kills: [kill] });
  assert.ok(!radarOnly(later.calls).some((call) => call.strokeStyle === "orange" || call.fillStyle === "orange"));
});

test("the tiny map draws tanks a few pixels across, whatever their size", () => {
  const game = makeGame();
  const seen: MinimapContact = { id: 1, color: "orange", position: { x: 500, y: 500 }, visible: true, strength: 1 };
  const remembered: MinimapContact = { id: 2, color: "violet", position: { x: 600, y: 500 }, visible: false, strength: 0.5 };
  const { calls, context } = recordingContext();
  // The map below the radar is 150 pixels for 1200 units: 8 units per pixel.
  new Minimap().draw(context, minimapRect({ x: 0, y: 0, width: 150, height: 1000 }, arena), 10, stateFor(game, [seen, remembered]));
  const dots = calls.filter((call) => call.method === "arc" && (call.args[0] === 500 || call.args[0] === 600));
  assert.deepEqual(dots.map((call) => call.args[2]), [8 * 1.6, 8 * 1.6]);
  // Remembered enemies are faint dots, not rings.
  const faint = calls.find((call) => call.method === "fill" && call.fillStyle === "violet");
  near(faint?.alpha ?? 0, 0.3);
  assert.ok(!calls.some((call) => call.method === "stroke" && call.strokeStyle === "violet"));
});

test("the radar with near terrain sits over the tiny map", () => {
  const game = makeGame();
  const room = { x: 0, y: 0, width: 200, height: 1000 };
  const rect = minimapRect(room, arena);
  near(rect.width, 200);
  near(rect.height, 200 * (1 + 0.08 + 0.6));
  const { calls, context } = recordingContext();
  new Minimap().draw(context, { ...rect, y: 0 }, 10, stateFor(game));
  // The radar is a 200-pixel circle at the top; the map fills the width below it.
  assert.ok(calls.some((call) => call.method === "arc" && call.args[0] === 100 && call.args[1] === 100 && call.args[2] === 100));
  // The radar shows nearby terrain, veiled beyond its inner ring.
  assert.deepEqual(calls.find((call) => call.method === "createRadialGradient")?.args, [100, 100, 100 / 3, 100, 100, 200 / 3]);
  const map = calls.find((call) => call.method === "rect")?.args as number[];
  near(map[1], 216);
  near(map[2], 200);
  near(map[3], 120);
});

test("the tiny map's and the radar's terrain are drawn once and copied onto each frame until the size changes", () => {
  const game = makeGame();
  const pictures: { canvas: HTMLCanvasElement; sizes: [number, number][]; calls: { method: string }[] }[] = [];
  const minimap = new Minimap(() => {
    const { context, calls } = recordingCanvasContext();
    const picture = { ...fakeCanvas(context), calls };
    pictures.push(picture);
    return picture.canvas;
  });
  // A square radar 200 pixels wide over the tiny map, at a position between pixels.
  const area = { x: 10.5, y: 20.25, width: 200, height: 200 * (1 + 0.08 + 720 / 1200) };
  const frame = (center: { x: number; y: number }) => {
    const { context, calls } = recordingCanvasContext();
    minimap.draw(context, area, 10, { ...stateFor(game), center });
    return calls.filter((call) => call.method === "drawImage").map((call) => call.args);
  };

  const scale = 100 / (160 * RADAR_RANGE);
  const first = frame({ x: 300, y: 360 });
  const moved = frame({ x: 310.5, y: 340 });
  assert.equal(pictures.length, 2);
  const [radar, map] = pictures;
  // The radar holds the whole arena at its scale, with a 2-pixel margin; it is copied around the moving center.
  assert.deepEqual(radar.sizes, [[Math.ceil(1200 * scale) + 4, Math.ceil(720 * scale) + 4]]);
  assert.deepEqual(first[0], [radar.canvas, 110.5 - 300 * scale - 2, 120.25 - 360 * scale - 2]);
  assert.deepEqual(moved[0], [radar.canvas, 110.5 - 310.5 * scale - 2, 120.25 - 340 * scale - 2]);
  // The tiny map starts at the whole pixel before its position, which it keeps within the picture.
  assert.deepEqual(map.sizes, [[201, 121]]);
  assert.deepEqual(first[1], [map.canvas, 10, 236]);
  assert.deepEqual(moved[1], [map.canvas, 10, 236]);
  assert.ok(map.calls.some((call) => call.method === "rect"));

  // A new size draws both again, on the same canvases.
  minimap.draw(recordingCanvasContext().context, { ...area, width: 100, height: area.height / 2 }, 10, stateFor(game));
  assert.equal(pictures.length, 2);
  assert.equal(radar.sizes.length, 2);
  assert.equal(map.sizes.length, 2);
});
