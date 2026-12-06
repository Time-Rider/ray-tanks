import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validateConfig } from "../src/config.ts";
import { isFree, type Arena } from "../src/arena.ts";
import { edges } from "../src/geometry.ts";
import { Game, type Controls } from "../src/game.ts";
import { registerBrain } from "../src/bots/modules.ts";
import { IDLE } from "../src/bots/types.ts";
import { BUILT_IN_CRATES } from "../src/crates/modules.ts";
import { modifierFrom } from "../src/crates/modifiers.ts";
import { mirage, MIRAGE_PHANTOMS } from "../src/crates/kinds/mirage.ts";
import { AVOID_RADII, PHANTOM_ID_BASE } from "../src/crates/phantoms.ts";
import { contacts } from "../src/game-modes/periscope.ts";
import { arenaView } from "../src/game-modes/view.ts";
import { renderScene } from "../src/render.ts";
import { recordingContext } from "./canvas-helpers.ts";

// A bot that never acts but records, each step, the ids of the enemies it knows.
const known = new Map<number, number[]>();
registerBrain({
  id: "test-witness", name: "Witness (test)", description: "Records what it sees.", usesPersonality: false,
  create: () => ({ update: (context) => {
    known.set(context.self.id, context.enemies.map((enemy) => enemy.id));
    return IDLE;
  } })
});

const defaults = validateConfig(JSON.parse(readFileSync(new URL("../public/config.json", import.meta.url), "utf8")));
const idle: Controls = { forward: false, backward: false, left: false, right: false, fire: false };

function seeded(seed: number): () => number {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
}

function arena(): Arena {
  const boundary = [{ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 1000, y: 600 }, { x: 0, y: 600 }];
  return { width: 1000, height: 600, boundary, obstacles: [], walls: edges(boundary) };
}

/** A match with three watching bots; tank `holder` gets a Mirage. */
function match(holder: number, seconds = 30) {
  const config = validateConfig({
    ...defaults,
    tank: { ...defaults.tank, spawnProtectionSeconds: 0 },
    bots: { ...defaults.bots, count: 3, algorithm: "test-witness", adaptive: false },
    crates: { ...defaults.crates, enabled: false, effectSeconds: seconds }
  });
  const game = new Game(config, seeded(4), arena());
  const positions = [{ x: 100, y: 300 }, { x: 500, y: 100 }, { x: 900, y: 300 }, { x: 500, y: 500 }];
  game.tanks.forEach((tank, index) => {
    tank.position = { ...positions[index] };
    tank.protection = 0;
  });
  game.tanks[holder].modifier = modifierFrom(mirage, config.crates);
  game.update(0.05, idle);
  return { game, config };
}

test("Mirage is a bad crate that lasts a time", () => {
  assert.ok(BUILT_IN_CRATES.includes(mirage));
  assert.equal(mirage.effect, "bad");
  assert.equal(mirage.lasts, "seconds");
});

test("a Mirage shows its holder phantoms that copy real opponents, and nobody else sees them", () => {
  const { game } = match(0);
  const phantoms = game.phantoms.map((phantom) => phantom.tank);
  assert.equal(phantoms.length, MIRAGE_PHANTOMS);
  assert.ok(phantoms.every((tank) => tank.id >= PHANTOM_ID_BASE));
  assert.equal(new Set(phantoms.map((tank) => tank.name)).size, MIRAGE_PHANTOMS, "each copies a different opponent");

  for (const phantom of phantoms) {
    const model = game.tanks.find((tank) => tank.name === phantom.name && tank.id !== 0);
    assert.ok(model, "copies a real opponent");
    assert.equal(phantom.color, model.color);
    assert.ok(isFree(game.arena, phantom.position, game.config.tank.radius));
    assert.ok(game.tanks.every((tank) => Math.hypot(tank.position.x - phantom.position.x,
      tank.position.y - phantom.position.y) >= game.config.tank.radius * 3), "placed away from every tank");
  }

  // Only the holder's view has them; the game's own tanks (scores, collisions, the leaderboard) do not.
  assert.equal(game.tanks.length, 4);
  assert.deepEqual(game.tanksSeenBy(0).slice(4), phantoms);
  assert.equal(game.tanksSeenBy(1), game.tanks);
  // Bots do not see the player's phantoms.
  assert.ok([1, 2, 3].every((id) => known.get(id)?.every((enemy) => enemy < PHANTOM_ID_BASE)));

  // On the player's screen they are drawn like tanks, with the copied names; Periscope lists them as contacts.
  const { context, calls } = recordingContext();
  renderScene(context, game, arenaView(game.arena, 1000, 600));
  const labels = calls.filter((call) => call.method === "fillText").map((call) => call.args[0]);

  for (const phantom of phantoms) {
    assert.equal(labels.filter((label) => label === phantom.name).length, 2, `${phantom.name} and its double`);
  }

  const listed = contacts(game, undefined, game.tanks[0].position, 160, 4).map((contact) => contact.tank.id);
  assert.ok(phantoms.every((phantom) => listed.includes(phantom.id)));
});

test("a bot with a Mirage sees the phantoms among its enemies; other bots and the player do not", () => {
  const { game } = match(2);
  const ids = game.phantoms.map((phantom) => phantom.tank.id);
  assert.equal(ids.length, MIRAGE_PHANTOMS);
  assert.ok(ids.every((id) => known.get(2)?.includes(id)), "the holder sees them");
  assert.ok([1, 3].every((id) => ids.every((phantom) => !known.get(id)?.includes(phantom))), "the others do not");
  assert.equal(game.tanksSeenBy(0), game.tanks, "nor does the player");
  // The player's screen shows nothing of them.
  const { context, calls } = recordingContext();
  renderScene(context, game, arenaView(game.arena, 1000, 600));
  const doubles = game.phantoms.map((phantom) => phantom.tank.name);
  const labels = calls.filter((call) => call.method === "fillText").map((call) => call.args[0]);
  assert.ok(doubles.every((name) => labels.filter((label) => label === name).length === 1));
});

test("phantoms are not there: beams pass through them, they score nothing, and they vanish", () => {
  const { game } = match(0);
  const [phantom] = game.phantoms;
  const shooter = game.tanks[1];
  // Line the shooter up with the phantom, with a real tank behind it on the same line.
  shooter.position = { x: 500, y: 100 };
  phantom.tank.position = { x: 500, y: 300 };
  game.tanks[3].position = { x: 500, y: 500 };
  shooter.angle = Math.PI / 2;
  shooter.cooldown = 0;
  game.fire(shooter);
  assert.equal(game.tanks[3].alive, false, "the beam went through the phantom to the tank behind it");
  assert.equal(shooter.score, 1);
  assert.ok(!game.phantoms.includes(phantom), "the phantom vanished");
  const fizzle = game.explosions.find((effect) => effect.kind === "fizzle");
  assert.equal(fizzle?.viewerId, 0, "only its viewer sees it fizzle");
  assert.equal(game.phantoms.length, MIRAGE_PHANTOMS - 1, "popped phantoms do not come back");

  // A tank running into one pops it, without being stopped.
  const [other] = game.phantoms;
  const driver = game.tanks[0];
  other.tank.position = { x: 500, y: 300 };
  driver.position = { x: 500 - game.config.tank.radius * 1.9, y: 300 };
  driver.angle = 0;
  game.update(0.3, { ...idle, forward: true });
  assert.equal(game.phantoms.length, 0);
  assert.ok(driver.position.x > 500 - game.config.tank.radius * 1.9 + 30, "it drove on, through where it was");
});

test("bots' phantoms fizzle out of the player's sight; phantoms go when the Mirage ends", () => {
  const { game } = match(2, 2);
  const [phantom] = game.phantoms;
  phantom.tank.position = { x: 500, y: 300 };
  phantom.route = [];
  game.tanks[2].position = { x: 900, y: 100 };
  game.fire(Object.assign(game.tanks[0], { position: { x: 300, y: 300 }, angle: 0, cooldown: 0 }));
  const { context, calls } = recordingContext();
  renderScene(context, game, arenaView(game.arena, 1000, 600));
  assert.ok(game.explosions.some((effect) => effect.kind === "fizzle" && effect.viewerId === 2));
  // The fizzle's specks (small arcs in the phantom's color) are not drawn for the player.
  assert.equal(calls.filter((call) => call.method === "arc" && call.fillStyle === phantom.tank.color).length, 0);

  for (let step = 0; step < 50; step++) {
    game.update(0.05, idle);
  }

  assert.equal(game.tanks[2].modifier, null);
  assert.deepEqual(game.phantoms, []);
});

test("phantoms drive about near their viewer and face it when they stop", () => {
  const { game } = match(0);
  const start = game.phantoms.map((phantom) => ({ ...phantom.tank.position }));

  for (let step = 0; step < 200; step++) {
    game.update(0.05, idle);

    for (const { tank } of game.phantoms) {
      assert.ok(isFree(game.arena, tank.position, game.config.tank.radius), "never inside a wall");
    }
  }

  assert.ok(game.phantoms.some((phantom, index) =>
    Math.hypot(phantom.tank.position.x - start[index].x, phantom.tank.position.y - start[index].y) > 50), "they moved");
  const waiting = game.phantoms.find((phantom) => !phantom.route.length);

  if (waiting) {
    const viewer = game.tanks[0].position;
    const facing = Math.atan2(viewer.y - waiting.tank.position.y, viewer.x - waiting.tank.position.x);
    game.update(1, idle);
    assert.ok(Math.abs(Math.atan2(Math.sin(waiting.tank.angle - facing), Math.cos(waiting.tank.angle - facing))) < 0.3);
  }
});

test("phantoms keep clear of real tanks, which cannot see them, so they last", () => {
  const { game } = match(0);
  const [phantom] = game.phantoms;
  const bot = game.tanks[1];
  phantom.tank.position = { x: 500, y: 300 };
  phantom.route = [];
  phantom.waitUntil = Infinity;
  phantom.replanAt = 0;
  bot.position = { x: 500 + game.config.tank.radius * (AVOID_RADII - 1), y: 300 };
  game.update(0.05, idle);
  assert.ok(phantom.route.length, "it drives off");
  assert.ok(phantom.route.every((point) => isFree(game.arena, point, game.config.tank.radius)));
  const goal = phantom.route.at(-1);
  assert.ok(goal && Math.hypot(goal.x - bot.position.x, goal.y - bot.position.y) >= game.config.tank.radius * AVOID_RADII,
    "to a spot away from the tank");
});
