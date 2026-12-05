import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validateConfig } from "../src/config.ts";
import { edges } from "../src/geometry.ts";
import { Game, type Controls } from "../src/game.ts";
import { REVERSE_ANGLE, steer } from "../src/steering.ts";
import { AIM_ZONE, DEAD_ZONE, STICK_RADIUS, TouchInput } from "../src/touch-controls.ts";

function near(actual: number, expected: number, tolerance = 1e-9): void {
  assert.ok(Math.abs(actual - expected) <= tolerance, `expected ${actual} to be within ${tolerance} of ${expected}`);
}

test("the stick turns the tank toward where it points, driving only as the tank comes round", () => {
  // Facing right, stick pointing straight down (clockwise on screen): turn right, no driving yet.
  const across = steer(0, { angle: Math.PI / 2, drive: 1 }, 2.8, 1 / 60);
  assert.equal(across.turn, 1);
  near(across.drive, 0);
  // Almost facing it: drive nearly at full speed and finish the turn exactly, without overshooting.
  const almost = steer(0, { angle: 0.01, drive: 1 }, 2.8, 1 / 60);
  near(almost.drive, Math.cos(0.01));
  near(almost.turn * 2.8 / 60, 0.01);
  // Turning the other way round for a stick on the other side.
  assert.equal(steer(0, { angle: -Math.PI / 2, drive: 1 }, 2.8, 1 / 60).turn, -1);
  // The stick's push sets the speed; in the aiming part it only turns the tank.
  near(steer(0, { angle: 0, drive: 0.5 }, 2.8, 1 / 60).drive, 0.5);
  const aiming = steer(0, { angle: 1, drive: 0 }, 2.8, 1 / 60);
  near(aiming.drive, 0);
  assert.equal(aiming.turn, 1);
});

test("a stick pointing behind the tank backs it up, turning its back toward the stick", () => {
  // Facing right, stick pointing left and a little down: reverse, turning the nose up so the back faces the stick.
  const back = steer(0, { angle: Math.PI - 0.2, drive: 1 }, 2.8, 1 / 60);
  near(back.drive, -Math.cos(0.2));
  assert.equal(back.turn, -1);
  // Just inside the reversing angle, the tank turns to face the stick instead.
  const round = steer(0, { angle: REVERSE_ANGLE - 0.01, drive: 1 }, 2.8, 1 / 60);
  assert.equal(round.turn, 1);
  near(round.drive, 0);
});

test("steering by the stick keeps turning the same way until the tank faces it, then drives straight", () => {
  const config = validateConfig(JSON.parse(readFileSync(new URL("../public/config.json", import.meta.url), "utf8")));
  config.bots = { ...config.bots, count: 0 };
  const outline = [{ x: 0, y: 0 }, { x: 1200, y: 0 }, { x: 1200, y: 720 }, { x: 0, y: 720 }];
  const game = new Game(config, () => 0.5, {
    width: 1200, height: 720, boundary: outline, obstacles: [], walls: edges(outline), spawnPoints: [{ x: 600, y: 360 }]
  });
  const [tank] = game.tanks;
  tank.angle = 0;
  const controls: Controls = { forward: false, backward: false, left: false, right: false, fire: false, stick: { angle: 2, drive: 1 } };
  let previous = Math.abs(2 - tank.angle);

  for (let frame = 0; frame < 60; frame++) {
    game.update(1 / 60, controls);
    const off = Math.abs(2 - tank.angle);
    assert.ok(off <= previous + 1e-12, "the tank never turns away from the stick");
    previous = off;
  }

  near(tank.angle, 2, 1e-9);
  const start = { ...tank.position };
  game.update(0.5, controls);
  // Straight along the stick's direction at full speed.
  near(Math.atan2(tank.position.y - start.y, tank.position.x - start.x), 2, 1e-6);
  near(Math.hypot(tank.position.x - start.x, tank.position.y - start.y), config.tank.speed * 0.5, 1e-6);
});

test("keyboard controls move the tank exactly as before when no stick is held", () => {
  const config = validateConfig(JSON.parse(readFileSync(new URL("../public/config.json", import.meta.url), "utf8")));
  config.bots = { ...config.bots, count: 0 };
  const outline = [{ x: 0, y: 0 }, { x: 1200, y: 0 }, { x: 1200, y: 720 }, { x: 0, y: 720 }];
  const arena = { width: 1200, height: 720, boundary: outline, obstacles: [], walls: edges(outline), spawnPoints: [{ x: 600, y: 360 }] };
  const keys: Controls = { forward: true, backward: false, left: false, right: true, fire: false };
  const [withoutStick, withNullStick] = [keys, { ...keys, stick: null }].map((controls) => {
    const game = new Game(config, () => 0.5, arena);
    game.tanks[0].angle = 0;
    game.update(0.5, controls);
    return { ...game.tanks[0].position, angle: game.tanks[0].angle };
  });
  near(withoutStick.angle, config.tank.turnSpeed * 0.5);
  assert.deepEqual(withNullStick, withoutStick);
});

test("a finger on the steering side holds a stick that turns and then drives as it is pushed further", () => {
  const input = new TouchInput();
  assert.equal(input.press(1, 100, 300, true), "steer");
  // Resting on the spot: no input yet.
  assert.deepEqual(input.read(), { stick: null, fire: false });
  input.move(1, 100 + STICK_RADIUS * DEAD_ZONE * 0.9, 300);
  assert.equal(input.read().stick, null);
  // A little push aims: it turns without driving.
  input.move(1, 100, 300 + STICK_RADIUS * AIM_ZONE * 0.9);
  const aim = input.read().stick;
  near(aim?.angle ?? NaN, Math.PI / 2);
  assert.equal(aim?.drive, 0);
  // Pushed all the way, it drives at full speed.
  input.move(1, 100 - STICK_RADIUS, 300);
  const full = input.read().stick;
  near(full?.angle ?? NaN, Math.PI);
  near(full?.drive ?? NaN, 1);
  // Halfway between the aiming ring and the rim, half speed.
  input.move(1, 100 - STICK_RADIUS * (AIM_ZONE + 1) / 2, 300);
  near(input.read().stick?.drive ?? NaN, 0.5);
  // A second finger on the steering side is ignored while the first one steers.
  assert.equal(input.press(2, 150, 300, true), null);
  input.release(1);
  assert.equal(input.read().stick, null);
  assert.equal(input.view, null);
});

test("the stick's center follows a thumb that slides past the knob's reach", () => {
  const input = new TouchInput();
  input.press(1, 100, 300, true);
  input.move(1, 100 + STICK_RADIUS + 40, 300);
  assert.deepEqual(input.view, { x: 140, y: 300, dx: STICK_RADIUS, dy: 0 });
  // Coming back, the knob moves within the ring at its new place.
  input.move(1, 140, 300);
  assert.deepEqual(input.view, { x: 140, y: 300, dx: 0, dy: 0 });
});

test("a tap on the firing side fires once even if it ends before a frame, and holding keeps firing", () => {
  const input = new TouchInput();
  assert.equal(input.press(5, 900, 300, false), "fire");
  input.release(5);
  // The next frame still sees the tap, once.
  assert.equal(input.read().fire, true);
  assert.equal(input.read().fire, false);

  input.press(6, 900, 300, false);
  assert.equal(input.read().fire, true);
  assert.equal(input.read().fire, true);
  input.release(6);
  assert.equal(input.read().fire, false);
});

test("steering and firing work at the same time, and a reset lets go of every touch", () => {
  const input = new TouchInput();
  input.press(1, 100, 300, true);
  input.move(1, 100 + STICK_RADIUS, 300);
  input.press(2, 900, 300, false);
  const both = input.read();
  assert.equal(both.fire, true);
  near(both.stick?.drive ?? NaN, 1);
  assert.equal(input.tracks(1) && input.tracks(2), true);
  // Moving the firing finger does not move the stick.
  input.move(2, 950, 350);
  near(input.read().stick?.angle ?? NaN, 0);

  input.press(3, 900, 300, false);
  input.reset();
  assert.deepEqual(input.read(), { stick: null, fire: false });
  assert.equal(input.touching, false);
});
