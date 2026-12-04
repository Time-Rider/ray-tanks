import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validateConfig } from "../src/config.ts";
import { edges } from "../src/geometry.ts";
import { Game, type Controls } from "../src/game.ts";
import { FollowCamera, GLIDE_SECONDS, viewHalfSize } from "../src/game-modes/camera.ts";
import { RESPAWN_FADE_SECONDS } from "../src/game-modes/fog-of-war.ts";
import { applyView, type View } from "../src/game-modes/view.ts";

const defaults = validateConfig(JSON.parse(readFileSync(new URL("../public/config.json", import.meta.url), "utf8")));
const idle: Controls = { forward: false, backward: false, left: false, right: false, fire: false };
const boundary = [{ x: 0, y: 0 }, { x: 600, y: 0 }, { x: 600, y: 400 }, { x: 0, y: 400 }];
const arena = {
  width: 600, height: 400, boundary, obstacles: [], walls: edges(boundary),
  // With Math.random at 0.5 the player takes the second spawn point.
  spawnPoints: [{ x: 500, y: 300 }, { x: 100, y: 100 }]
};

function makeGame(): Game {
  return new Game({ ...defaults, bots: { ...defaults.bots, count: 1 } }, () => 0.5, arena);
}

function centerOf(view: View): { x: number; y: number } {
  return { x: view.world.x + view.world.width / 2, y: view.world.y + view.world.height / 2 };
}

function near(actual: number, expected: number, tolerance = 1e-9): void {
  assert.ok(Math.abs(actual - expected) <= tolerance, `expected ${actual} to be within ${tolerance} of ${expected}`);
}

test("a follow camera puts the tank in the middle of the whole canvas, zoomed to show the extent", () => {
  const game = makeGame();
  const player = game.tanks[0];
  assert.deepEqual(player.position, { x: 100, y: 100 });
  const camera = new FollowCamera(game, 150);
  const wide = camera.view(1000, 600);
  assert.deepEqual(wide.screen, { x: 0, y: 0, width: 1000, height: 600 });
  assert.deepEqual(centerOf(wide), { x: 100, y: 100 });
  // The shorter side shows the extent on both sides of the tank, and the scale is the same on both axes.
  near(wide.world.height, 300);
  near(wide.world.width, 500);
  const tall = camera.view(400, 800);
  near(tall.world.width, 300);
  near(tall.world.height, 600);
  // Near the arena edge the view reaches past it rather than moving the tank off center.
  assert.ok(wide.world.x < 0 && wide.world.y < 0);
});

test("a follow camera keeps the tank in the middle as it moves, without turning the map", () => {
  const game = makeGame();
  const player = game.tanks[0];
  game.tanks[1].alive = false;
  game.tanks[1].respawnIn = 100;
  player.angle = 0;
  const camera = new FollowCamera(game, 150);
  const before = camera.view(1000, 600);
  game.update(0.5, { ...idle, forward: true, right: true });
  assert.ok(player.position.x > 110);
  const after = camera.view(1000, 600);
  assert.deepEqual(centerOf(after), player.position);
  assert.equal(after.world.width, before.world.width);
  assert.equal(after.world.height, before.world.height);

  // The tank turned, but views have no rotation: only scale and offset.
  const transforms: number[][] = [];
  applyView({ setTransform: (...args: number[]) => transforms.push(args) } as unknown as CanvasRenderingContext2D, after);
  assert.notEqual(player.angle, 0);
  assert.deepEqual([transforms[0][1], transforms[0][2]], [0, 0]);
  near(transforms[0][0], transforms[0][3]);
  // The tank is drawn in the middle of the canvas.
  near(transforms[0][0] * player.position.x + transforms[0][4], 500);
  near(transforms[0][3] * player.position.y + transforms[0][5], 300);
});

test("a follow camera stays on a destroyed tank and glides to where it respawns", () => {
  const game = makeGame();
  const player = game.tanks[0];
  const camera = new FollowCamera(game, 150);
  game.time = 3;
  player.alive = false;
  assert.deepEqual(centerOf(camera.view(1000, 600)), { x: 100, y: 100 });
  game.time = 4;
  player.alive = true;
  player.position = { x: 500, y: 100 };
  player.spawnedAt = 4;
  assert.deepEqual(centerOf(camera.view(1000, 600)), { x: 100, y: 100 });
  game.time = 4 + RESPAWN_FADE_SECONDS / 2;
  const halfway = centerOf(camera.view(1000, 600));
  near(halfway.x, 300);
  near(halfway.y, 100);
  // While paused the game time does not advance, and neither does the camera.
  assert.deepEqual(centerOf(camera.view(1000, 600)), halfway);
  game.time = 4 + RESPAWN_FADE_SECONDS;
  assert.deepEqual(centerOf(camera.view(1000, 600)), { x: 500, y: 100 });
  // Once there, it follows the tank again.
  player.position = { x: 510, y: 120 };
  game.time = 10;
  assert.deepEqual(centerOf(camera.view(1000, 600)), { x: 510, y: 120 });
});

test("a follow camera can follow any tank and rejects invalid settings", () => {
  const game = makeGame();
  assert.deepEqual(centerOf(new FollowCamera(game, 100, 1).view(200, 200)), { x: 500, y: 300 });
  assert.throws(() => new FollowCamera(game, 100, 5), /no tank 5/);
  assert.throws(() => new FollowCamera(game, 0), /positive extent/);
  assert.throws(() => new FollowCamera(game, Number.NaN), /positive extent/);
});

test("a view's half size fits the extent to its shorter side", () => {
  assert.deepEqual(viewHalfSize(100, 2), { x: 200, y: 100 });
  assert.deepEqual(viewHalfSize(100, 0.5), { x: 100, y: 200 });
  assert.deepEqual(viewHalfSize(100, 1), { x: 100, y: 100 });
});

test("a follow camera glides to another tank it is told to follow, and back", () => {
  const game = makeGame();
  const [player, bot] = game.tanks;
  const camera = new FollowCamera(game, 150);
  assert.equal(camera.targetId, 0);
  game.time = 2;
  assert.deepEqual(camera.center(), player.position);
  camera.follow(1);
  assert.equal(camera.targetId, 1);
  assert.deepEqual(camera.center(), { x: 100, y: 100 });
  game.time = 2 + GLIDE_SECONDS / 2;
  const halfway = camera.center();
  near(halfway.x, 300);
  near(halfway.y, 200);
  // Following the same tank again changes nothing.
  camera.follow(1);
  assert.deepEqual(camera.center(), halfway);

  // Switching back mid-glide starts from where the view is, so it never jumps.
  camera.follow(0);
  assert.deepEqual(camera.center(), halfway);
  game.time = 2 + GLIDE_SECONDS;
  const between = camera.center();
  assert.ok(between.x < 300 && between.x > 100);
  game.time = 2 + GLIDE_SECONDS * 1.5;
  assert.deepEqual(camera.center(), player.position);
  assert.deepEqual(bot.position, { x: 500, y: 300 });
  assert.throws(() => camera.follow(7), /no tank 7/);
});
