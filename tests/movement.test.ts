import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validateConfig } from "../src/config.ts";
import type { Arena } from "../src/arena.ts";
import { edges } from "../src/geometry.ts";
import { ALIGN_SPEED, Game, type Controls } from "../src/game.ts";
import { drawTanks } from "../src/render.ts";
import { recordingContext } from "./canvas-helpers.ts";

const defaults = validateConfig(JSON.parse(readFileSync(new URL("../public/config.json", import.meta.url), "utf8")));
const config = validateConfig({
  ...defaults,
  bots: { ...defaults.bots, count: 1, adaptive: false },
  crates: { ...defaults.crates, enabled: false }
});
const { radius, speed } = config.tank;
const idle: Controls = { forward: false, backward: false, left: false, right: false, fire: false };
const STEP = 0.05;

function seeded(seed: number): () => number {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
}

function box(): Arena {
  const boundary = [{ x: 0, y: 0 }, { x: 600, y: 0 }, { x: 600, y: 400 }, { x: 0, y: 400 }];
  return { width: 600, height: 400, boundary, obstacles: [], walls: edges(boundary) };
}

/** A tank touching the right wall, heading `degrees` (0 is straight at the wall, 90 straight down along it). */
function atWall(degrees: number) {
  const game = new Game(config, seeded(3), box());
  const [tank, bot] = game.tanks;
  bot.position = { x: 100, y: 100 };
  tank.position = { x: 600 - radius - 1e-6, y: 200 };
  tank.angle = degrees * Math.PI / 180;
  return { game, tank };
}

test("a tank driving squarely into a wall stops: no sliding, no turning", () => {
  const { game, tank } = atWall(0);
  game.update(1, { ...idle, forward: true });
  assert.ok(Math.abs(tank.position.y - 200) < 1e-6);
  assert.equal(tank.angle, 0);
});

test("a tank pushing into a wall at an angle scrapes along it slowly and swings round to line up with it", () => {
  const { game, tank } = atWall(45);
  game.update(STEP, { ...idle, forward: true });
  const slid = tank.position.y - 200;
  // Far slower than the sideways part of its motion (which it used to keep whole): the cube of sin 45°.
  assert.ok(Math.abs(slid - speed * STEP * Math.SQRT1_2 ** 3) < 0.2, `${slid}`);
  assert.ok(slid < speed * STEP * Math.SQRT1_2 * 0.6);
  // It turned toward running down the wall (90°), at the full swing rate, 45° being where it is fastest.
  assert.ok(Math.abs(tank.angle - (Math.PI / 4 + ALIGN_SPEED * STEP)) < 1e-6);

  // Pushing on, it lines up and gathers speed along the wall, but never turns past it.
  for (let step = 0; step < 20; step++) {
    game.update(STEP, { ...idle, forward: true });
  }

  assert.ok(tank.angle > Math.PI * 0.4 && tank.angle < Math.PI / 2, `${tank.angle}`);
  const before = tank.position.y;
  game.update(STEP, { ...idle, forward: true });
  assert.ok(tank.position.y - before > speed * STEP * 0.85, "nearly full speed once lined up");
});

test("a tank meeting a wall at a glancing angle runs along it at nearly full speed", () => {
  const { game, tank } = atWall(80);
  game.update(STEP, { ...idle, forward: true });
  assert.ok(tank.position.y - 200 > speed * STEP * 0.9);
  assert.ok(tank.angle > 80 * Math.PI / 180 && tank.angle < 81 * Math.PI / 180, "a slight swing");
});

test("backing into a wall at an angle, the tank swings its rear round to line up, and sliding is slow too", () => {
  const { game, tank } = atWall(180 + 45); // Rear toward the wall, backing down and right.
  game.update(STEP, { ...idle, backward: true });
  const slid = tank.position.y - 200;
  assert.ok(slid > 0 && slid < config.tank.reverseSpeed * STEP * Math.SQRT1_2 * 0.6, `${slid}`);
  // Its motion (backwards, down and into the wall) swings toward running straight down the wall, so its heading
  // turns from 225° toward 270°.
  assert.ok(tank.angle > Math.PI * 1.25 && tank.angle < Math.PI * 1.5);
});

test("tracks show on both sides of every tank, and their treads roll as it drives", () => {
  const game = new Game(config, seeded(3), box());
  const [tank] = game.tanks;
  tank.position = { x: 300, y: 200 };
  tank.angle = 0;
  const treads = () => {
    const { context, calls } = recordingContext();
    drawTanks(context, [tank], radius, { cooldownSeconds: 3, respawnSeconds: 2.5 });
    assert.equal(calls.filter((call) => call.method === "roundRect").length, 4, "two tracks, the body, the barrel");
    return calls.filter((call) => call.method === "fillRect").map((call) => call.args[0] as number);
  };
  const still = treads();
  assert.ok(still.length >= 10, "tread bars on both tracks");
  game.update(0.05, { ...idle, forward: true });
  assert.ok((tank.tread ?? 0) > 0);
  assert.notDeepEqual(treads(), still, "the treads rolled");
});
