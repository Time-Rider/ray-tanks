import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validateConfig } from "../src/config.ts";
import { createArena, findSpawn, isFree, type Arena } from "../src/arena.ts";
import { distance, edges, type Vector } from "../src/geometry.ts";
import { traceLaser } from "../src/laser.ts";
import { findPath, isPathClear, smoothPath } from "../src/navigation.ts";
import { Game, type Controls } from "../src/game.ts";
import { AdaptiveDifficulty, ADAPTIVE_INTERVAL } from "../src/bots/adaptive.ts";
import { byLevel } from "../src/bots/level.ts";
import { brainModule, brainModules, BUILT_IN_BRAINS, DEFAULT_ALGORITHM, registerBrain } from "../src/bots/modules.ts";
import { canSee, FULL_VISION, Perception, type ShotEvent, type TankState, type VisionRules } from "../src/bots/perception.ts";
import { buildExposureMap, exposureAt, UNREACHABLE } from "../src/bots/services/exposure.ts";
import { castBeam, wallSetFor } from "../src/bots/services/raycast.ts";
import { findShots, hitChance } from "../src/bots/services/shots.ts";
import { IDLE } from "../src/bots/types.ts";

const defaultConfig = validateConfig(JSON.parse(readFileSync(new URL("../public/config.json", import.meta.url), "utf8")));
const config = validateConfig({
  ...defaultConfig,
  tank: { ...defaultConfig.tank, spawnProtectionSeconds: 0 }
});
const still: Controls = { forward: false, backward: false, left: false, right: false, fire: false };

registerBrain({ id: "test-still", name: "Still (test)", description: "Does nothing.", usesPersonality: false, create: () => ({ update: () => IDLE }) });

function seeded(seed: number): () => number {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
}

function box(width: number, height: number, obstacles: Vector[][] = []): Arena {
  const boundary = [{ x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: height }, { x: 0, y: height }];
  return { width, height, boundary, obstacles, walls: [boundary, ...obstacles].flatMap(edges) };
}

const pillar = [{ x: 280, y: 120 }, { x: 320, y: 120 }, { x: 320, y: 280 }, { x: 280, y: 280 }];

test("built-in algorithms are registered once, in order, with Utility AI as the default", () => {
  assert.deepEqual(BUILT_IN_BRAINS.map((module) => module.id), ["utility", "random-walk", "pursuit"]);
  assert.deepEqual(BUILT_IN_BRAINS.map((module) => module.name), ["Utility AI", "Random", "Pursuit"]);
  assert.equal(DEFAULT_ALGORITHM, "utility");
  assert.equal(config.bots.algorithm, "utility");
  assert.deepEqual(brainModules().slice(0, 3), [...BUILT_IN_BRAINS]);
  assert.equal(brainModule("utility").usesPersonality, true);
  assert.equal(brainModule("pursuit").usesPersonality, false);
  assert.throws(() => registerBrain({ ...BUILT_IN_BRAINS[0] }), /already registered/);
  assert.throws(() => brainModule("telepathy"), /Unknown bot algorithm "telepathy"/);
});

test("a registered algorithm becomes a valid setting", () => {
  assert.equal(validateConfig({ ...config, bots: { ...config.bots, algorithm: "test-still" } }).bots.algorithm, "test-still");
});

test("level values are interpolated between the anchors at levels 1, 5, and 10", () => {
  const anchors = [10, 50, 100] as const;
  assert.equal(byLevel(1, anchors), 10);
  assert.equal(byLevel(3, anchors), 30);
  assert.equal(byLevel(5, anchors), 50);
  assert.equal(byLevel(7.5, anchors), 75);
  assert.equal(byLevel(10, anchors), 100);
  assert.equal(byLevel(0, anchors), 10);
  assert.equal(byLevel(12, anchors), 100);
});

function tank(id: number, x: number, y: number, alive = true): TankState {
  return { id, position: { x, y }, angle: 0, alive, protection: 0 };
}

test("with full vision a bot sees every living opponent", () => {
  const eyes = new Perception(1, FULL_VISION);
  const known = eyes.update({ x: 0, y: 0 }, [tank(0, 900, 900), tank(1, 0, 0), tank(2, 50, 50, false)], [], 0, 3, 5);
  assert.deepEqual(known.map((item) => [item.id, item.visible]), [[0, true]]);
});

test("fog of war hides distant tanks, but a shot reveals the shooter and tanks near its beam to everyone", () => {
  const fog: VisionRules = { radius: 200, revealRadius: 40, revealSeconds: 0.3 };
  const shooter = tank(2, 800, 100);
  const bystander = tank(3, 800, 430);
  const far = tank(4, 100, 600);
  assert.equal(canSee(fog, { x: 100, y: 100 }, tank(0, 250, 100), [], 0), true);
  assert.equal(canSee(fog, { x: 100, y: 100 }, shooter, [], 0), false);
  const shot: ShotEvent = { sequence: 0, shooterId: 2, time: 1, points: [{ x: 800, y: 100 }, { x: 800, y: 500 }] };
  assert.equal(canSee(fog, { x: 100, y: 100 }, shooter, [shot], 1.2), true);
  assert.equal(canSee(fog, { x: 100, y: 100 }, bystander, [shot], 1.2), true);
  assert.equal(canSee(fog, { x: 100, y: 100 }, far, [shot], 1.2), false);
  assert.equal(canSee(fog, { x: 100, y: 100 }, shooter, [shot], 1.31), false);
});

test("a bot remembers where it last saw an opponent, for a while, and judges its reload from seen shots", () => {
  const fog: VisionRules = { radius: 200, revealRadius: 40, revealSeconds: 0.3 };
  const eyes = new Perception(1, fog);
  const me = { x: 100, y: 100 };
  const shot: ShotEvent = { sequence: 0, shooterId: 2, time: 1, points: [{ x: 800, y: 100 }, { x: 600, y: 100 }] };
  assert.deepEqual(eyes.update(me, [tank(1, 100, 100), tank(2, 800, 100)], [], 0.5, 3, 5), []);

  let known = eyes.update(me, [tank(1, 100, 100), tank(2, 800, 100)], [shot], 1, 3, 5);
  assert.deepEqual(known.map((item) => [item.id, item.visible, item.readyIn]), [[2, true, 3]]);

  known = eyes.update(me, [tank(1, 100, 100), tank(2, 700, 300)], [shot], 3, 3, 5);
  assert.deepEqual(known.map((item) => [item.id, item.visible, item.position, item.readyIn]), [[2, false, { x: 800, y: 100 }, 1]]);

  assert.deepEqual(eyes.update(me, [tank(1, 100, 100), tank(2, 700, 300)], [shot], 6.1, 3, 5), [], "forgotten after 5 s");

  // Destroyed tanks are forgotten at once; after respawning their gun is known to be loaded.
  const again: ShotEvent = { sequence: 1, shooterId: 2, time: 6, points: [{ x: 150, y: 100 }, { x: 600, y: 100 }] };
  known = eyes.update(me, [tank(1, 100, 100), tank(2, 150, 100)], [shot, again], 6.5, 3, 5);
  assert.equal(known[0].readyIn, 2.5);
  assert.deepEqual(eyes.update(me, [tank(1, 100, 100), tank(2, 150, 100, false)], [shot, again], 6.6, 3, 5), []);
  known = eyes.update(me, [tank(1, 100, 100), tank(2, 150, 100)], [shot, again], 6.7, 3, 5);
  assert.equal(known[0].readyIn, 0);
});

test("adaptive difficulty lowers levels while the player loses and restores them as the player recovers", () => {
  const adaptive = new AdaptiveDifficulty(0, 6);
  assert.equal(adaptive.level(6), 6);

  for (const time of [1, 2, 3]) {
    adaptive.record(time, 1, 0);
  }

  adaptive.record(4, 2, 3); // Bots fighting each other do not count.
  adaptive.update(ADAPTIVE_INTERVAL - 0.1);
  assert.equal(adaptive.reduction, 0, "waits for the next check");
  adaptive.update(ADAPTIVE_INTERVAL);
  assert.equal(adaptive.reduction, 1);
  assert.equal(adaptive.level(6), 5);
  assert.equal(adaptive.level(1), 1, "never below level 1");

  for (let check = 2; check < 10; check++) {
    adaptive.record(check * ADAPTIVE_INTERVAL - 1, 1, 0);
    adaptive.update(check * ADAPTIVE_INTERVAL);
  }

  assert.equal(adaptive.reduction, 5, "never more than the highest chosen level allows");

  // The player recovers: enough kills and no more deaths than kills in the last minute.
  const later = 200;
  adaptive.record(later, 0, 1);
  adaptive.record(later + 1, 0, 2);
  adaptive.update(later + 2 * ADAPTIVE_INTERVAL);
  assert.equal(adaptive.reduction, 4);
  assert.equal(adaptive.level(6), 2);
});

test("the fast planning beam agrees with the game's laser", () => {
  for (let seed = 1; seed <= 6; seed++) {
    const arena = createArena(config, seeded(seed));
    const random = seeded(seed + 100);
    const walls = wallSetFor(arena.walls);

    for (let beam = 0; beam < 200; beam++) {
      const origin = findSpawn(arena, config.tank.radius, [], random) as Vector;
      const target = findSpawn(arena, config.tank.radius, [origin], random) as Vector;
      const angle = random() * Math.PI * 2;
      const direction = { x: Math.cos(angle), y: Math.sin(angle) };
      const expected = traceLaser(origin, direction, arena.walls, [{ id: 7, position: target, radius: 20 }], 1, 3);
      const ends: Vector[] = [];
      const result = castBeam(walls, origin.x, origin.y, direction.x, direction.y, 3, [{ id: 7, x: target.x, y: target.y, radius: 20 }],
        (_fromX, _fromY, toX, toY) => ends.push({ x: toX, y: toY }));
      assert.equal(result.hitId, expected.hitId);
      assert.equal(result.reflections, expected.reflections);
      assert.equal(ends.length, expected.points.length - 1);
      ends.forEach((end, index) => assert.ok(distance(end, expected.points[index + 1]) < 1e-6));
    }
  }
});

test("shot planning finds direct shots with their tolerance and bank shots around cover", () => {
  const open = box(600, 400);
  const [direct] = findShots({ x: 100, y: 200 }, 1, [{ id: 2, position: { x: 500, y: 200 }, radius: 20 }], open.walls, { maxBounces: 0 });
  assert.equal(direct.targetId, 2);
  assert.equal(direct.reflections, 0);
  assert.ok(Math.abs(direct.angle) < 1e-3);
  assert.ok(Math.abs(direct.window - 2 * Math.asin(20 / 400)) < 0.01, `window ${direct.window}`);
  assert.equal(hitChance(direct, 0), 1);
  assert.ok(Math.abs(hitChance(direct, direct.window) - 0.5) < 1e-9);

  // A wall across the middle with gaps only at the top and bottom.
  const covered = box(600, 400, [[{ x: 290, y: 60 }, { x: 310, y: 60 }, { x: 310, y: 340 }, { x: 290, y: 340 }]]);
  const targets = [{ id: 2, position: { x: 450, y: 200 }, radius: 20 }];
  assert.deepEqual(findShots({ x: 150, y: 200 }, 1, targets, covered.walls, { maxBounces: 0 }), []);
  const banked = findShots({ x: 150, y: 200 }, 1, targets, covered.walls, { maxBounces: 1 });
  assert.ok(banked.length > 0 && banked.every((plan) => plan.reflections === 1));

  for (const plan of banked) {
    const trace = traceLaser({ x: 150, y: 200 }, { x: Math.cos(plan.angle), y: Math.sin(plan.angle) }, covered.walls, targets, 1, 1);
    assert.equal(trace.hitId, 2);
  }
});

test("exposure maps grade how many bounces a beam from the source needs to reach each place", () => {
  const arena = box(600, 400, [pillar]);
  const map = buildExposureMap(arena, { x: 100, y: 200 }, 2, 20, 720);
  assert.equal(exposureAt(map, { x: 200, y: 200 }), 0);
  assert.equal(exposureAt(map, { x: 100, y: 50 }), 0);
  assert.ok(exposureAt(map, { x: 500, y: 200 }) >= 1, "behind the pillar");
  assert.notEqual(exposureAt(map, { x: 500, y: 200 }), UNREACHABLE);
  assert.equal(exposureAt(map, { x: -50, y: 200 }), UNREACHABLE);
});

test("smoothed routes skip grid waypoints but stay clear of obstacles", () => {
  const arena = box(600, 400, [pillar]);
  const start = { x: 100, y: 200 };
  const goal = { x: 500, y: 210 };
  const path = findPath(arena, start, goal, 20) as Vector[];
  const smooth = smoothPath(arena, start, path, 20);
  assert.ok(smooth.length < path.length);
  assert.deepEqual(smooth.at(-1), goal);
  let previous = start;

  for (const point of smooth) {
    assert.ok(isPathClear(arena, previous, point, 20));
    previous = point;
  }
});

test("each bot can have its own algorithm and level", () => {
  const game = new Game({ ...config, bots: { ...config.bots, count: 3, adaptive: false } }, seeded(3), box(900, 600), {
    botProfiles: [{ algorithm: "pursuit", level: 2 }, {}, { level: 9, distance: 1 }]
  });
  assert.deepEqual(game.botProfile(1), { algorithm: "pursuit", level: 2, distance: 0.5, activity: 0.5 });
  assert.deepEqual(game.botProfile(2), { algorithm: "utility", level: 5, distance: 0.5, activity: 0.5 });
  assert.deepEqual(game.botProfile(3), { algorithm: "utility", level: 9, distance: 1, activity: 0.5 });
  assert.equal(game.botProfile(0), null, "the player has no bot profile");
  assert.equal(game.botLevel(3), 9);
  assert.equal(game.adaptive, null, "adaptive difficulty is off");
  assert.ok(new Game(config, seeded(3), box(900, 600)).adaptive, "adaptive difficulty is on by default");
});

test("adaptive difficulty in a match lowers bot levels after the player keeps dying", () => {
  const game = new Game({ ...config, bots: { ...config.bots, count: 1, adaptive: true, level: 7 } }, seeded(3), box(900, 600),
    { botProfiles: [{ algorithm: "test-still" }] });
  const [player, bot] = game.tanks;

  for (let death = 0; death < 3; death++) {
    player.alive = true;
    player.protection = 0;
    player.position = { x: 300, y: 300 };
    bot.position = { x: 100, y: 300 };
    bot.angle = 0;
    bot.cooldown = 0;
    assert.equal(game.fire(bot), true);
    assert.equal(player.alive, false);
  }

  game.update(ADAPTIVE_INTERVAL + 0.1, still);
  assert.equal(game.botLevel(1), 6);
});

function runUntil(game: Game, seconds: number, done: () => boolean): boolean {
  for (let step = 0; step < seconds * 60; step++) {
    game.update(1 / 60, still);

    if (done()) {
      return true;
    }
  }

  return false;
}

test("a strong Utility AI bot lines up and destroys a sitting opponent without snapping its aim", () => {
  const game = new Game({ ...config, bots: { ...config.bots, count: 1, level: 10 } }, seeded(5), box(600, 400));
  const [player, bot] = game.tanks;
  player.position = { x: 500, y: 200 };
  bot.position = { x: 100, y: 300 };
  bot.angle = Math.PI;
  bot.cooldown = 0;
  let largestTurn = 0;
  let heading = bot.angle;
  const hit = runUntil(game, 3, () => {
    largestTurn = Math.max(largestTurn, Math.abs(Math.atan2(Math.sin(bot.angle - heading), Math.cos(bot.angle - heading))));
    heading = bot.angle;
    return !player.alive;
  });
  assert.ok(hit, "destroyed the player");
  assert.ok(largestTurn <= config.tank.turnSpeed / 60 + 1e-9, `turned ${largestTurn} in one step`);
});

test("a strong Utility AI bot leaves a loaded opponent's line of fire while it reloads", () => {
  const arena = box(600, 400, [pillar]);
  const game = new Game({ ...config, bots: { ...config.bots, count: 2, level: 10 } }, seeded(8), arena,
    { botProfiles: [{}, { algorithm: "test-still" }] });
  const [player, bot, sentry] = game.tanks;
  player.position = { x: 560, y: 40 };
  player.protection = 100;
  sentry.position = { x: 480, y: 200 };
  bot.position = { x: 200, y: 200 };
  bot.cooldown = config.laser.cooldownSeconds;
  const exposed = () => traceLaser(sentry.position, { x: bot.position.x - sentry.position.x, y: bot.position.y - sentry.position.y },
    arena.walls, [{ id: bot.id, position: bot.position, radius: config.tank.radius }], sentry.id, 0).hitId === bot.id;
  game.update(1 / 60, still);
  assert.equal(exposed(), false, "starts behind the pillar");
  bot.position = { x: 250, y: 340 };
  assert.equal(exposed(), true, "moved into the open");
  assert.ok(runUntil(game, 2, () => !exposed()), "took cover again");
  assert.ok(isFree(arena, bot.position, config.tank.radius));
});

test("with limited vision a bot only knows about opponents it has seen or heard fire", () => {
  const fog: VisionRules = { radius: 150, revealRadius: 40, revealSeconds: 0.3 };
  const game = new Game({ ...config, bots: { ...config.bots, count: 2, level: 10 } }, seeded(9), box(900, 600),
    { botProfiles: [{}, { algorithm: "test-still" }], vision: fog });
  const [player, bot, sentry] = game.tanks;
  player.position = { x: 850, y: 550 };
  player.protection = 100;
  bot.position = { x: 100, y: 100 };
  sentry.position = { x: 700, y: 100 };
  sentry.angle = Math.PI / 2;
  sentry.protection = 0;
  game.update(1 / 60, still);
  assert.equal(game.botState(1)?.targetId ?? null, null, "nobody in sight");
  sentry.cooldown = 0;
  assert.equal(game.fire(sentry), true);
  runUntil(game, 1, () => game.botState(1)?.targetId === sentry.id);
  assert.equal(game.botState(1)?.targetId, sentry.id, "heard the shot and targets the shooter");
});
