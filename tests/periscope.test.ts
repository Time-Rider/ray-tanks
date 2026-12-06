import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validateConfig } from "../src/config.ts";
import { edges } from "../src/geometry.ts";
import { Game, type Controls, type Tank } from "../src/game.ts";
import {
  contacts, contactText, edgeArrows, PeriscopeDisplay, rectEdgePoint, sidebarLayout, type Contact
} from "../src/game-modes/periscope.ts";
import { ArenaLayer } from "../src/render.ts";
import { fakeCanvas } from "./canvas-helpers.ts";

const defaults = validateConfig(JSON.parse(readFileSync(new URL("../public/config.json", import.meta.url), "utf8")));
const idle: Controls = { forward: false, backward: false, left: false, right: false, fire: false };
const outline = [{ x: 0, y: 0 }, { x: 1200, y: 0 }, { x: 1200, y: 720 }, { x: 0, y: 720 }];
const arena = {
  width: 1200, height: 720, boundary: outline, obstacles: [], walls: edges(outline),
  // With Math.random at 0.5 the player takes the second spawn point and the bot the first.
  spawnPoints: [{ x: 1000, y: 600 }, { x: 200, y: 200 }]
};

function near(actual: number, expected: number, tolerance = 1e-9): void {
  assert.ok(Math.abs(actual - expected) <= tolerance, `expected ${actual} to be within ${tolerance} of ${expected}`);
}

/** A slow player and bot, with the player's awareness driven by a stub whose visibility the test sets. */
function makeGame(): { game: Game; player: Tank; bot: Tank; seen: Map<number, number> } {
  const config = structuredClone(defaults);
  config.bots = { ...config.bots, count: 1 };
  config.tank = { ...config.tank, speed: 1, reverseSpeed: 1, spawnProtectionSeconds: 0 };
  config.fog = { ...config.fog, botMemorySeconds: 4 };
  config.laser = { ...config.laser, maxBounces: 1 };
  const game = new Game(config, () => 0.5, arena);
  const [player, bot] = game.tanks;
  assert.deepEqual([player.position, bot.position], [{ x: 200, y: 200 }, { x: 1000, y: 600 }]);
  bot.cooldown = 100;
  const seen = new Map<number, number>();
  game.watch(0, { tankVisibility: (tank) => seen.get(tank.id) ?? 0 }, 4);
  return { game, player, bot, seen };
}

test("contacts report what the player knows of each enemy, and arrows point to those out of the scope", () => {
  const { game, bot, seen } = makeGame();
  const center = { x: 200, y: 200 };
  const status = () => contacts(game, game.awarenessOf(0), center, 160, 4)[0];
  assert.equal(status().status, "unknown");
  assert.equal(contactText(status()), "NO CONTACT");
  assert.deepEqual(edgeArrows([status()], center, 160), []);

  // Spotted far away, for example by its laser: full strength, with an arrow pointing at it.
  seen.set(1, 1);
  game.update(0.02, idle);
  const spotted = status();
  assert.equal(spotted.status, "spotted");
  assert.equal(spotted.strength, 1);
  const [arrow] = edgeArrows([spotted], center, 160);
  assert.equal(arrow.color, bot.color);
  near(arrow.angle, Math.atan2(400, 800), 1e-3);
  assert.equal(arrow.strength, 1);

  // Out of sight, it is remembered where it was seen, fading over the memory time.
  seen.set(1, 0);
  game.update(1, idle);
  const remembered = status();
  assert.equal(remembered.status, "remembered");
  near(remembered.age, 1, 0.03);
  near(remembered.strength, 0.75, 0.01);
  assert.match(contactText(remembered), /^SEEN 1\.0s AGO$/);
  assert.ok(Math.abs(edgeArrows([remembered], center, 160)[0].strength - 0.75) < 0.01);

  // Within the scope no arrow is needed.
  bot.position = { x: 300, y: 250 };
  seen.set(1, 1);
  game.update(0.02, idle);
  assert.equal(status().status, "in-sight");
  assert.equal(contactText(status()), "IN SIGHT");
  assert.deepEqual(edgeArrows([status()], center, 160), []);

  bot.alive = false;
  assert.equal(status().status, "destroyed");
  assert.equal(contactText(status()), "DESTROYED");
  assert.equal(contacts(game, undefined, center, 160, 4)[0].status, "destroyed");
  bot.alive = true;
  assert.equal(contacts(game, undefined, center, 160, 4)[0].status, "unknown");
});

test("arrows leave out faded memories", () => {
  const tank = { color: "red" } as Tank;
  const faded: Contact = { tank, status: "remembered", position: { x: 900, y: 0 }, age: 4, strength: 0 };
  assert.deepEqual(edgeArrows([faded], { x: 0, y: 0 }, 100), []);
});

/** A canvas context that records each call with the styles in effect when it was made. */
function recordingContext() {
  const calls: { method: string; args: unknown[]; fillStyle: unknown; strokeStyle: unknown; alpha: number }[] = [];
  const state: Record<string | symbol, unknown> = { globalAlpha: 1, fillStyle: "", strokeStyle: "" };
  const context = new Proxy({} as CanvasRenderingContext2D, {
    get(_target, property) {
      if (property === "createRadialGradient" || property === "createLinearGradient") {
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

test("while the player waits to respawn, the view follows the tank that destroyed them", () => {
  const { game, player, bot } = makeGame();
  const display = new PeriscopeDisplay(game, 160);
  assert.equal(display.killCam, null);
  bot.position = { x: 600, y: 200 };
  bot.angle = Math.PI;
  bot.cooldown = 0;
  game.time = 1;
  assert.equal(game.fire(bot), true);
  assert.equal(player.alive, false);
  assert.equal(display.killCam, bot);

  const { view } = sidebarLayout(1000, 600, arena);
  const draw = () => {
    const recorded = recordingContext();
    display.draw(recorded.context, 1000, 600);
    const transform = recorded.calls.find((call) => call.method === "setTransform")?.args as number[];
    return {
      texts: recorded.calls.filter((call) => call.method === "fillText").map((call) => String(call.args[0])),
      centerX: (view.width / 2 - transform[4]) / transform[0],
      rims: recorded.calls.filter((call) => call.method === "strokeRect").map((call) => call.strokeStyle),
      bars: recorded.calls.filter((call) => call.method === "fillRect").map((call) => call.fillStyle)
    };
  };
  const first = draw();
  assert.ok(first.texts.includes("KILL CAM · NOVA"));
  // The player's respawn countdown is a bar in the player's color, not digits.
  assert.ok(first.texts.includes("RESPAWN"));
  assert.ok(!first.texts.some((text) => /^RESPAWN .*\d/.test(text)));
  assert.ok(first.bars.includes(player.color));
  assert.ok(first.rims.includes(bot.color));
  // The view glides from where the player died to the killer, and its border takes the killer's color.
  near(first.centerX, 200);
  game.time = 2;
  near(draw().centerX, 600);

  // After respawning, the scope is the player's again.
  game.update(defaults.tank.respawnSeconds + 0.1, idle);
  assert.equal(player.alive, true);
  assert.equal(display.killCam, null);
  assert.ok(!draw().texts.some((text) => text.startsWith("KILL CAM")));
});

test("in Periscope, the shot that destroys the player shows where the killer is, on the list and then by an arrow", async () => {
  const { gameMode } = await import("../src/game-modes/modes.ts");
  const config = structuredClone(defaults);
  config.bots = { ...config.bots, count: 1 };
  config.tank = { ...config.tank, speed: 1, reverseSpeed: 1, spawnProtectionSeconds: 0 };
  config.laser = { ...config.laser, maxBounces: 1 };
  config.periscope = { viewRadius: 160 };
  const game = new Game(config, () => 0.5, arena);
  const periscope = gameMode("periscope");
  periscope.setUp(game);
  const [player, bot] = game.tanks;
  // The bot fires from far outside the scope and destroys the player.
  bot.angle = Math.atan2(player.position.y - bot.position.y, player.position.x - bot.position.x);
  bot.cooldown = 0;
  const shotPosition = { ...bot.position };
  assert.equal(game.fire(bot), true);
  game.update(0.02, idle);
  assert.equal(player.alive, false);
  const known = game.awarenessOf(0)?.sighting(1);
  assert.ok(known);
  assert.deepEqual(known.position, shotPosition);
  const [killer] = contacts(game, game.awarenessOf(0), player.position, 160, config.fog.botMemorySeconds);
  assert.equal(killer.status, "spotted");
});

test("arrows on a rectangular view sit where the bearing meets its edge, inset", () => {
  const rect = { x: 0, y: 0, width: 400, height: 200 };
  assert.deepEqual(rectEdgePoint(rect, 0, 10), { x: 390, y: 100 });
  const up = rectEdgePoint(rect, -Math.PI / 2, 10);
  near(up.x, 200);
  near(up.y, 10);
  // Toward a corner, the nearer edge wins: the top, for a wide view.
  const corner = rectEdgePoint(rect, -Math.PI / 4, 10);
  near(corner.y, 10);
  near(corner.x, 290);
});

function drawShape(display: PeriscopeDisplay, width = 1000, height = 600) {
  const recorded = recordingContext();
  display.draw(recorded.context, width, height);
  const transform = recorded.calls.find((call) => call.method === "setTransform")?.args as number[];
  return { ...recorded, transform };
}

test("the sidebar layout gives the view all but a narrow sidebar, with the minimap at its top", () => {
  const wide = sidebarLayout(1000, 600, arena);
  assert.deepEqual(wide.view, { x: 0, y: 0, width: 830, height: 600 });
  assert.deepEqual(wide.sidebar, { x: 830, y: 0, width: 170, height: 600 });
  const pad = wide.unit * 0.6;
  near(wide.minimap.x, 830 + pad);
  near(wide.minimap.y, pad);
  // The radar, a gap of 8% of its width, and the tiny map with the arena's shape, stacked.
  const stack = 1 + 0.08 + 720 / 1200;
  near(wide.minimap.width, 170 - pad * 2);
  near(wide.minimap.height, (170 - pad * 2) * stack);

  // On a tall canvas the sidebar runs along the bottom.
  const tall = sidebarLayout(500, 900, arena);
  assert.deepEqual(tall.view, { x: 0, y: 0, width: 500, height: 747 });
  assert.deepEqual(tall.sidebar, { x: 0, y: 747, width: 500, height: 153 });
  near(tall.minimap.height, 153 - tall.unit * 1.2);
  near(tall.minimap.width, tall.minimap.height / stack);
});

test("the default view fills all but the sidebar, soft-edged, with the radar, tiny map, and contacts beside it", () => {
  const { game, player, bot, seen } = makeGame();
  seen.set(1, 1);
  game.update(0.02, idle);
  seen.set(1, 0);
  game.update(0.5, idle);
  const display = new PeriscopeDisplay(game, 160);
  const { calls, transform } = drawShape(display);
  const layout = sidebarLayout(1000, 600, arena);
  // The view's height shows 160 units above and below the player, who is in the middle of the view.
  near(transform[0], 300 / 160);
  near(transform[0] * player.position.x + transform[4], 415);
  near(transform[3] * player.position.y + transform[5], 300);
  assert.equal(calls.filter((call) => call.method === "createLinearGradient").length, 4);
  // The radar is the circle at the top of the sidebar; the tiny map, as wide as the radar, is below it.
  const { minimap } = layout;
  assert.ok(calls.some((call) => call.method === "arc" && call.args[0] === minimap.x + minimap.width / 2 &&
    call.args[2] === minimap.width / 2));
  const tiny = calls.find((call) => call.method === "rect" && call.args[0] === minimap.x &&
    Number(call.args[1]) > minimap.y + minimap.width)?.args as number[];
  near(tiny[2], minimap.width);
  near(tiny[1] + tiny[3], minimap.y + minimap.height);
  // The contact list is below it, with short statuses.
  const heading = calls.find((call) => call.method === "fillText" && call.args[0] === "CONTACTS");
  assert.ok(Number(heading?.args[1]) > layout.sidebar.x && Number(heading?.args[2]) > minimap.y + minimap.height);
  assert.ok(calls.some((call) => call.method === "fillText" && call.args[0] === "0.5s AGO"));
  // The bot's arrow is on the edge of the view, not of the whole canvas.
  const translate = calls.filter((call) => call.method === "translate").at(-1)?.args as number[];
  assert.ok(translate[0] < layout.view.width);
  assert.ok(calls.some((call) => call.method === "fill" && call.fillStyle === bot.color));
});

test("contact statuses can be shortened for the narrow sidebar", () => {
  const tank = { color: "red", name: "NOVA" } as Tank;
  const remembered: Contact = { tank, status: "remembered", position: { x: 0, y: 0 }, age: 2.345, strength: 0.4 };
  assert.equal(contactText(remembered), "SEEN 2.3s AGO");
  assert.equal(contactText(remembered, true), "2.3s AGO");
  assert.equal(contactText({ ...remembered, status: "spotted" }, true), "SPOTTED");
});

test("when the player destroys a bot, its color glows on the radar's rim", () => {
  const { game, player, bot } = makeGame();
  const display = new PeriscopeDisplay(game, 160);
  bot.position = { x: 400, y: 200 };
  bot.protection = 0;
  player.angle = 0;
  player.cooldown = 0;
  assert.equal(game.fire(player), true);
  assert.equal(bot.alive, false);
  const { calls } = drawShape(display);
  assert.ok(calls.some((call) => call.method === "fillText" && call.args[0] === "✕ NOVA"));
  assert.ok(calls.some((call) => call.method === "stroke" && call.strokeStyle === bot.color));
  // The glow lasts a moment.
  game.time += 2;
  assert.ok(!drawShape(display).calls.some((call) => call.method === "fillText" && call.args[0] === "✕ NOVA"));
});

test("in a tall arena the sidebar's contact list sits beside the minimap", () => {
  const tallOutline = [{ x: 0, y: 0 }, { x: 600, y: 0 }, { x: 600, y: 1000 }, { x: 0, y: 1000 }];
  const config = structuredClone(defaults);
  config.bots = { ...config.bots, count: 1 };
  const game = new Game(config, () => 0.5, {
    width: 600, height: 1000, boundary: tallOutline, obstacles: [], walls: edges(tallOutline),
    spawnPoints: [{ x: 500, y: 900 }, { x: 100, y: 100 }]
  });
  const display = new PeriscopeDisplay(game, 160);
  const { calls } = drawShape(display, 600, 1000);
  const layout = sidebarLayout(600, 1000, game.arena);
  const heading = calls.find((call) => call.method === "fillText" && call.args[0] === "CONTACTS");
  assert.ok(Number(heading?.args[1]) > layout.minimap.x + layout.minimap.width);
  assert.ok(Number(heading?.args[2]) > layout.sidebar.y);
});

test("the scope copies the arena from the canvas's arena layer when it is given one", () => {
  const { game } = makeGame();
  const { canvas, sizes } = fakeCanvas();
  const display = new PeriscopeDisplay(game, 160);
  const recorded = recordingContext();
  display.draw(recorded.context, 1000, 600, new ArenaLayer(() => canvas));
  // The view is 600 pixels tall for 320 units: the arena is drawn at 1.875 pixels per unit, with its margin
  // (rounding may add a pixel).
  assert.equal(sizes.length, 1);
  assert.ok(Math.abs(sizes[0][0] - (2250 + 96)) <= 1 && Math.abs(sizes[0][1] - (1350 + 96)) <= 1, String(sizes));
  assert.equal(recorded.calls.filter((call) => call.method === "drawImage" && call.args[0] === canvas).length, 1);
});
