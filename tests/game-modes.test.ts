import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validateConfig } from "../src/config.ts";
import { edges } from "../src/geometry.ts";
import { Game } from "../src/game.ts";
import { DEFAULT_GAME_MODE, GAME_MODES, gameMode, periscopeSight } from "../src/game-modes/modes.ts";
import { FogOfWar } from "../src/game-modes/fog-of-war.ts";
import { FULL_VISIBILITY } from "../src/game-modes/perception.ts";
import { PeriscopeDisplay } from "../src/game-modes/periscope.ts";

const config = validateConfig(JSON.parse(readFileSync(new URL("../public/config.json", import.meta.url), "utf8")));
const boundary = [{ x: 0, y: 0 }, { x: 600, y: 0 }, { x: 600, y: 400 }, { x: 0, y: 400 }];
const arena = {
  width: 600, height: 400, boundary, obstacles: [], walls: edges(boundary),
  spawnPoints: [{ x: 60, y: 60 }, { x: 540, y: 340 }]
};

test("game modes have unique ids and names, and the default is Clear Sight", () => {
  assert.deepEqual(GAME_MODES.map((mode) => mode.id), ["clear-sight", "fog-of-war", "periscope"]);
  assert.equal(new Set(GAME_MODES.map((mode) => mode.name)).size, GAME_MODES.length);
  assert.equal(gameMode(DEFAULT_GAME_MODE).name, "Clear Sight");

  for (const mode of GAME_MODES) {
    assert.ok(mode.summary.length > 0 && mode.tip.length > 0);
  }
});

test("each mode creates what the player sees of a game", () => {
  const game = new Game({ ...config, bots: { ...config.bots, count: 1 } }, () => 0, arena);
  const clear = gameMode("clear-sight").setUp(game);
  assert.equal(clear, FULL_VISIBILITY);
  assert.equal(clear.tankVisibility(game.tanks[1]), 1);
  assert.equal(clear.drawShade, undefined);
  const fog = gameMode("fog-of-war").setUp(game);
  assert.ok(fog instanceof FogOfWar);
  assert.equal(fog.tankVisibility(game.tanks[0]), 1);
  assert.equal(fog.tankVisibility(game.tanks[1]), 0);
});

test("unknown game modes are rejected", () => {
  assert.throws(() => gameMode("shadow-of-war"), /Unknown game mode: shadow-of-war/);
});

test("Periscope plays by Fog of War rules with the scope's reach, on its own display", () => {
  const game = new Game({ ...config, bots: { ...config.bots, count: 1 } }, () => 0, arena);
  const periscope = gameMode("periscope");
  assert.equal(periscope.name, "Periscope");
  const perception = periscope.setUp(game);
  // What the player knows of the arena, shown on the tactical map: a Fog of War with the scope's reach.
  assert.ok(perception instanceof FogOfWar);
  assert.equal(perception.tankVisibility(game.tanks[1]), 0);
  const sight = periscopeSight(config);
  assert.equal(sight.visionRadius, config.periscope.viewRadius + config.tank.radius);
  assert.equal(sight.fadeWidth, config.fog.fadeWidth);
  assert.ok(game.awarenessOf(0));
  assert.equal(periscope.memorySeconds?.(config), config.fog.botMemorySeconds);
  const display = periscope.createDisplay?.(game, perception);
  assert.ok(display instanceof PeriscopeDisplay);
});

test("only Periscope has its own display; the other modes show the whole arena", () => {
  assert.equal(gameMode("clear-sight").createDisplay, undefined);
  assert.equal(gameMode("fog-of-war").createDisplay, undefined);
});
