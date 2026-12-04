import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validateConfig } from "../src/config.ts";
import { createArena, isFree } from "../src/arena.ts";
import { edges } from "../src/geometry.ts";
import { Game, type Controls } from "../src/game.ts";
import { registerBrain } from "../src/bots/modules.ts";
import { IDLE } from "../src/bots/types.ts";

// A bot algorithm that never moves or fires, for tests that need a passive opponent.
registerBrain({ id: "test-idle", name: "Idle (test)", description: "Does nothing.", usesPersonality: false, create: () => ({ update: () => IDLE }) });
const idleBots = { botProfiles: [{ algorithm: "test-idle" }] };

const defaultConfig = validateConfig(JSON.parse(readFileSync(new URL("../public/config.json", import.meta.url), "utf8")));
const config = validateConfig({
  ...defaultConfig,
  tank: { ...defaultConfig.tank, spawnProtectionSeconds: 0 }
});
const controls: Controls = {
  forward: false,
  backward: false,
  left: false,
  right: false,
  fire: false
};

function seeded(seed: number): () => number {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
}

const boundary = [
  {
    x: 0,
    y: 0
  },
  {
    x: 600,
    y: 0
  },
  {
    x: 600,
    y: 400
  },
  {
    x: 0,
    y: 400
  }
];
const obstacle = [
  {
    x: 280,
    y: 100
  },
  {
    x: 320,
    y: 130
  },
  {
    x: 300,
    y: 300
  },
  {
    x: 270,
    y: 270
  }
];
const arena = {
  width: 600,
  height: 400,
  boundary,
  obstacles: [obstacle],
  walls: [
    boundary,
    obstacle
  ].flatMap(edges)
};

test("default arenas have the configured polygon count and valid placements", () => {
  for (let seed = 0; seed < 30; seed++) {
    const generated = createArena(config, seeded(seed));
    assert.ok(generated.obstacles.length >= config.arena.obstacleMinCount);
    assert.ok(generated.obstacles.length <= config.arena.obstacleMaxCount);

    for (const polygon of generated.obstacles) {
      assert.ok(polygon.length >= config.arena.obstacleMinVertices);
      assert.ok(polygon.length <= config.arena.obstacleMaxVertices);
      assert.equal(isFree(generated, polygon[0], config.tank.radius), false);
    }
  }
});

test("invalid configuration is reported instead of silently defaulting", () => {
  assert.throws(() => validateConfig({}), /section.*missing/);
  assert.throws(() => validateConfig({
    ...config,
    laser: {
      ...config.laser,
      maxBounces: -1
    }
  }), /laser.maxBounces/);
  assert.throws(() => validateConfig({
    ...config,
    arena: {
      ...config.arena,
      obstacleMinCount: 4,
      obstacleMaxCount: 1
    }
  }), /minimums/);
  assert.throws(() => validateConfig({ ...config, bots: { ...config.bots, algorithm: "telepathy" } }), /bots.algorithm must be one of/);
  assert.throws(() => validateConfig({ ...config, bots: { ...config.bots, adaptive: 1 } }), /bots.adaptive must be true or false/);
  assert.throws(() => validateConfig({ ...config, bots: { ...config.bots, level: 11 } }), /bots.level/);
  assert.throws(() => new Game(config, seeded(1), undefined, { botProfiles: [{ level: 0 }] }), /Bot level/);
  assert.throws(() => new Game(config, seeded(1), undefined, { botProfiles: [{ algorithm: "telepathy" }] }), /Unknown bot algorithm/);
  assert.throws(() => new Game(config, seeded(1), undefined, { botProfiles: [{ activity: 2 }] }), /Bot activity/);
  assert.throws(() => new Game({
    ...config,
    tank: {
      ...config.tank,
      speed: 0
    }
  }), /tank.speed/);
});

test("tanks start protected and cannot fire until their protection expires", () => {
  const game = new Game({ ...defaultConfig, bots: { ...defaultConfig.bots, count: 1 } }, seeded(4), arena);
  const [player, bot] = game.tanks;
  assert.equal(player.protection, defaultConfig.tank.spawnProtectionSeconds);
  assert.equal(bot.protection, defaultConfig.tank.spawnProtectionSeconds);
  assert.equal(game.fire(player), false);
  game.update(defaultConfig.tank.spawnProtectionSeconds, controls);
  assert.equal(player.protection, 0);
  assert.equal(game.fire(player), true);
});

test("invalid or excessive simulation intervals are rejected without changing game state", () => {
  const game = new Game({
    ...config,
    bots: {
      ...config.bots,
      count: 0
    }
  }, seeded(4), arena);
  const player = game.tanks[0];
  const position = { ...player.position };

  for (const invalid of [
    -1,
    NaN,
    Infinity
  ]) {
    assert.throws(() => game.update(invalid, controls), /finite nonnegative/);
    assert.throws(() => game.update(0.1, controls, invalid), /finite nonnegative/);
  }

  assert.throws(() => game.update(100000, controls), /too many simulation steps/);
  game.update(0, controls);
  assert.deepEqual(player.position, position);
  assert.equal(game.clock.elapsed, 0);
});

test("a tank from another game cannot fire into this match", () => {
  const solo = {
    ...config,
    bots: {
      ...config.bots,
      count: 0
    }
  };
  const first = new Game(solo, seeded(4), arena);
  const second = new Game(solo, seeded(5), arena);
  assert.throws(() => first.fire(second.tanks[0]), /does not belong/);
  assert.equal(first.beams.length, 0);
});

test("impossible tank placement reports an error instead of starting an incomplete match", () => {
  const solo = {
    ...config,
    bots: {
      ...config.bots,
      count: 0
    }
  };
  assert.throws(() => new Game(solo, () => 0, arena), /Could not place all tanks/);
});

test("movement cannot tunnel through a polygon even with a long update", () => {
  const game = new Game({
    ...config,
    bots: {
      ...config.bots,
      count: 0
    }
  }, seeded(4), arena);
  const player = game.tanks[0];
  player.position = {
    x: 200,
    y: 200
  };
  player.angle = 0;
  game.update(2, {
    ...controls,
    forward: true
  });
  assert.ok(player.position.x < 270);
  assert.ok(isFree(arena, player.position, config.tank.radius));
});

test("hit awards points, shooter survives, cooldown and respawn use configured times", () => {
  const game = new Game({
    ...config,
    tank: { ...config.tank, respawnSeconds: 2.5 },
    laser: { ...config.laser, cooldownSeconds: 1.5 },
    bots: {
      ...config.bots,
      count: 1
    }
  }, seeded(9), arena);
  const [player, bot] = game.tanks;
  player.position = {
    x: 100,
    y: 60
  };
  player.angle = 0;
  bot.position = {
    x: 200,
    y: 60
  };
  assert.equal(game.fire(player), true);
  assert.equal(player.alive, true);
  assert.equal(bot.alive, false);
  assert.equal(player.score, config.laser.pointsPerHit);
  assert.equal(game.fire(player), false);
  game.update(game.config.laser.cooldownSeconds - 0.1, controls);
  assert.equal(bot.alive, false);
  assert.ok(player.cooldown > 0);
  game.update(0.11, controls);
  assert.equal(player.cooldown, 0);
  assert.equal(bot.alive, false);
  game.update(game.config.tank.respawnSeconds - game.config.laser.cooldownSeconds, controls);
  assert.equal(bot.alive, true);
  assert.equal(game.fire(player), true);
});

test("bot shots can destroy another tank but never themselves", () => {
  const game = new Game({
    ...config,
    bots: {
      ...config.bots,
      count: 1
    }
  }, seeded(13), arena);
  const [player, bot] = game.tanks;
  player.position = {
    x: 100,
    y: 60
  };
  bot.position = {
    x: 200,
    y: 60
  };
  bot.angle = Math.PI;
  bot.cooldown = 0;
  assert.equal(game.fire(bot), true);
  assert.equal(player.alive, false);
  assert.equal(bot.alive, true);
  assert.equal(bot.score, config.laser.pointsPerHit);
});

test("bots move and fire automatically", () => {
  const game = new Game({
    ...config,
    bots: {
      ...config.bots,
      count: 1,
      algorithm: "random-walk"
    }
  }, seeded(21), arena);
  const [player, bot] = game.tanks;
  player.position = {
    x: 100,
    y: 60
  };
  bot.position = {
    x: 200,
    y: 60
  };
  bot.angle = 0;
  bot.cooldown = 0;
  game.update(0.1, controls);
  assert.ok(Math.hypot(bot.position.x - 200, bot.position.y - 60) > 1);
  assert.equal(game.beams.length, 1);
  assert.ok(bot.cooldown > 0);
});

test("player input fires a beam that expires after its visibility time", () => {
  const solo = { ...config, bots: { ...config.bots, count: 0 } };
  const game = new Game(solo, seeded(4), arena);
  game.update(0.01, { ...controls, fire: true });
  assert.equal(game.beams.length, 1);
  game.update(config.laser.visibleSeconds + 0.1, controls);
  assert.equal(game.beams.length, 0);
});

test("protected tanks are ignored by shots until protection expires", () => {
  const game = new Game({ ...config, bots: { ...config.bots, count: 1 } }, seeded(9), arena);
  const [player, bot] = game.tanks;
  player.position = { x: 100, y: 60 };
  player.angle = 0;
  bot.position = { x: 200, y: 60 };
  bot.protection = 1;
  assert.equal(game.fire(player), true);
  assert.equal(bot.alive, true);
  assert.equal(player.score, 0);
  player.cooldown = 0;
  bot.protection = 0;
  assert.equal(game.fire(player), true);
  assert.equal(bot.alive, false);
  assert.equal(player.score, config.laser.pointsPerHit);
});

test("random bots turn toward opponents at the normal turn speed and reverse after hitting a wall", () => {
  const settings = { ...config, bots: { ...config.bots, count: 1, algorithm: "random-walk", level: 10 } };
  const game = new Game(settings, seeded(21), arena);
  const [player, bot] = game.tanks;
  player.position = { x: 560, y: 60 };
  bot.position = { x: 100, y: 60 };
  bot.angle = Math.PI / 2;
  bot.cooldown = 100;
  game.update(0.05, controls);
  // Level 10 always aims without error, but turning takes time: no instant snap.
  assert.ok(Math.abs(bot.angle) > 0.1 && Math.abs(bot.angle - Math.PI / 2) <= config.tank.turnSpeed * 0.05 + 1e-9);

  for (let step = 0; step < 13; step++) {
    game.update(0.05, controls);
  }

  const toPlayer = Math.atan2(player.position.y - bot.position.y, player.position.x - bot.position.x);
  assert.ok(Math.abs(Math.atan2(Math.sin(bot.angle - toPlayer), Math.cos(bot.angle - toPlayer))) < 0.05, `heading ${bot.angle}`);

  bot.position = { x: config.tank.radius + 0.5, y: 180 };
  bot.angle = Math.PI;
  game.update(0.01, controls);
  game.update(0.05, controls);
  assert.ok(bot.position.x > config.tank.radius + 0.5, "backed away from the wall");
});

test("a blocked respawn is retried", () => {
  const settings = {
    ...config,
    arena: { ...config.arena },
    bots: { ...config.bots, count: 1, algorithm: "pursuit" }
  };
  const next = seeded(4);
  let forced: number | null = null;
  const game = new Game(settings, () => forced ?? next(), arena);
  const [player, bot] = game.tanks;
  settings.arena.placementAttempts = 1;
  player.position = { x: 100, y: 60 };
  bot.alive = false;
  bot.respawnIn = 0;
  forced = 0;
  game.update(0.01, controls);
  assert.equal(bot.alive, false);
  assert.equal(bot.respawnIn, 0);
  forced = 0.25;
  game.update(0.01, controls);
  assert.equal(bot.alive, true);
  assert.deepEqual(bot.position, { x: 150, y: 100 });
  assert.equal(bot.protection, config.tank.spawnProtectionSeconds);
});

test("custom cooldown and respawn delays affect the running game", () => {
  const custom = {
    ...config,
    tank: {
      ...config.tank,
      respawnSeconds: 1.5
    },
    laser: {
      ...config.laser,
      cooldownSeconds: 0.5
    },
    bots: {
      ...config.bots,
      count: 1
    }
  };
  const game = new Game(custom, seeded(9), arena);
  const [player, bot] = game.tanks;
  player.position = {
    x: 100,
    y: 60
  };
  player.angle = 0;
  bot.position = {
    x: 200,
    y: 60
  };
  assert.equal(game.fire(player), true);
  game.update(0.4, controls);
  assert.equal(game.fire(player), false);
  assert.equal(bot.alive, false);
  game.update(0.2, controls);
  assert.equal(game.fire(player), true);
  game.update(0.8, controls);
  assert.equal(bot.alive, false);
  game.update(0.2, controls);
  assert.equal(bot.alive, true);
});

test("match ends at the configured time and prevents further movement and firing", () => {
  const timed = {
    ...config,
    match: { durationSeconds: 1 },
    bots: {
      ...config.bots,
      count: 0
    }
  };
  const game = new Game(timed, seeded(4), arena);
  const player = game.tanks[0];
  player.position = {
    x: 100,
    y: 60
  };
  player.angle = 0;
  game.update(0.8, {
    ...controls,
    forward: true
  });
  assert.equal(game.clock.finished, false);
  game.update(1, {
    ...controls,
    forward: true
  });
  assert.equal(game.clock.remaining, 0);
  assert.equal(game.clock.finished, true);
  const endPosition = { ...player.position };
  game.update(1, {
    ...controls,
    forward: true,
    fire: true
  });
  assert.deepEqual(player.position, endPosition);
  assert.equal(game.fire(player), false);
  assert.equal(game.beams.length, 0);
});

test("clock uses real elapsed time while movement remains frame-capped", () => {
  const timed = {
    ...config,
    match: { durationSeconds: 0.5 },
    bots: {
      ...config.bots,
      count: 0
    }
  };
  const game = new Game(timed, seeded(4), arena);
  const player = game.tanks[0];
  player.position = {
    x: 100,
    y: 60
  };
  player.angle = 0;
  game.update(0.1, {
    ...controls,
    forward: true
  }, 1);
  assert.equal(game.clock.finished, true);
  assert.ok(Math.abs(player.position.x - (100 + 0.1 * config.tank.speed)) < 1e-6);
});

test("A* pursuit bots turn toward visible opponents and fire", () => {
  const tactical = {
    ...config,
    bots: {
      ...config.bots,
      count: 1,
      algorithm: "pursuit",
      level: 10
    }
  };
  const game = new Game(tactical, seeded(13), arena);
  const [player, bot] = game.tanks;
  player.position = {
    x: 100,
    y: 60
  };
  bot.position = {
    x: 200,
    y: 60
  };
  bot.angle = 0;
  bot.cooldown = 0;
  game.update(0.01, controls);
  assert.equal(player.alive, true, "a half turn cannot happen instantly");

  for (let step = 0; step < 40 && player.alive; step++) {
    game.update(0.05, controls);
  }

  assert.equal(player.alive, false);
  assert.equal(bot.score, config.laser.pointsPerHit);
});

test("A* pursuit bots steer around an obstacle toward an opponent", () => {
  const boundary = [
    {
      x: 0,
      y: 0
    },
    {
      x: 300,
      y: 0
    },
    {
      x: 300,
      y: 200
    },
    {
      x: 0,
      y: 200
    }
  ];
  const obstacle = [
    {
      x: 140,
      y: 60
    },
    {
      x: 160,
      y: 60
    },
    {
      x: 160,
      y: 140
    },
    {
      x: 140,
      y: 140
    }
  ];
  const field = {
    width: 300,
    height: 200,
    boundary,
    obstacles: [obstacle],
    walls: [
      boundary,
      obstacle
    ].flatMap(edges)
  };
  const tactical = {
    ...config,
    tank: {
      ...config.tank,
      radius: 10,
      speed: 75,
      turnSpeed: 4
    },
    bots: {
      ...config.bots,
      count: 1,
      algorithm: "pursuit"
    }
  };
  const game = new Game(tactical, seeded(13), field);
  const [player, bot] = game.tanks;
  player.position = {
    x: 250,
    y: 100
  };
  player.protection = 100;
  bot.position = {
    x: 50,
    y: 100
  };
  bot.angle = 0;
  bot.cooldown = 100;

  for (let index = 0; index < 180; index++) {
    game.update(0.05, controls);
    assert.ok(isFree(field, bot.position, tactical.tank.radius));
  }

  assert.ok(bot.position.x > 170, `bot stopped at ${bot.position.x}, ${bot.position.y}`);
});

test("A* pursuit bots can use a bank shot against an opponent behind cover", () => {
  const boundary = [
    {
      x: 0,
      y: 0
    },
    {
      x: 300,
      y: 0
    },
    {
      x: 300,
      y: 200
    },
    {
      x: 0,
      y: 200
    }
  ];
  const obstacle = [
    {
      x: 140,
      y: 60
    },
    {
      x: 160,
      y: 60
    },
    {
      x: 160,
      y: 140
    },
    {
      x: 140,
      y: 140
    }
  ];
  const field = {
    width: 300,
    height: 200,
    boundary,
    obstacles: [obstacle],
    walls: [
      boundary,
      obstacle
    ].flatMap(edges)
  };
  const tactical = {
    ...config,
    tank: {
      ...config.tank,
      radius: 10
    },
    bots: {
      ...config.bots,
      count: 1,
      algorithm: "pursuit",
      level: 10
    }
  };
  const game = new Game(tactical, seeded(13), field);
  const [player, bot] = game.tanks;
  player.position = {
    x: 250,
    y: 100
  };
  bot.position = {
    x: 50,
    y: 100
  };
  bot.cooldown = 0;

  for (let step = 0; step < 60 && player.alive; step++) {
    game.update(0.02, controls);
  }

  assert.equal(player.alive, false);
  assert.equal(bot.score, config.laser.pointsPerHit);
  assert.equal(game.beams.length, 1);
  assert.equal(game.beams[0].points.length, 3);
});

test("opposing movement and turn inputs cancel each other", () => {
  const solo = {
    ...config,
    bots: { ...config.bots, count: 0 }
  };
  const game = new Game(solo, seeded(4), arena);
  const player = game.tanks[0];
  player.position = { x: 100, y: 60 };
  player.angle = 0;
  game.update(0.1, {
    ...controls,
    forward: true,
    backward: true,
    left: true,
    right: true
  });
  assert.deepEqual(player.position, { x: 100, y: 60 });
  assert.equal(player.angle, 0);
  assert.equal(game.clock.elapsed, 0.1);
});

test("reverse input uses reverse speed without changing the tank heading", () => {
  const solo = {
    ...config,
    bots: { ...config.bots, count: 0 }
  };
  const game = new Game(solo, seeded(4), arena);
  const player = game.tanks[0];
  player.position = { x: 100, y: 60 };
  player.angle = 0;
  game.update(0.1, {
    ...controls,
    backward: true
  });
  assert.ok(Math.abs(player.position.x - (100 - config.tank.reverseSpeed * 0.1)) < 1e-6);
  assert.equal(player.position.y, 60);
  assert.equal(player.angle, 0);
});

test("living tanks block movement but destroyed tanks do not", () => {
  const settings = {
    ...config,
    bots: { ...config.bots, count: 1 }
  };
  const game = new Game(settings, seeded(9), arena, idleBots);
  const [player, bot] = game.tanks;
  player.position = { x: 100, y: 60 };
  player.angle = 0;
  bot.position = { x: 150, y: 60 };
  game.update(0.2, { ...controls, forward: true });
  assert.ok(player.position.x <= bot.position.x - 2 * config.tank.radius);
  const blockedPosition = player.position.x;

  bot.alive = false;
  bot.respawnIn = 10;
  game.update(0.2, { ...controls, forward: true });
  assert.ok(player.position.x > blockedPosition);
  assert.ok(player.position.x > bot.position.x - 2 * config.tank.radius);
  assert.equal(bot.alive, false);
});

test("holding fire respects cooldown and releasing it stops new shots", () => {
  const settings = {
    ...config,
    bots: { ...config.bots, count: 0 },
    laser: { ...config.laser, cooldownSeconds: 0.25, visibleSeconds: 2 }
  };
  const game = new Game(settings, seeded(4), arena);
  game.update(0.01, { ...controls, fire: true });
  assert.equal(game.beams.length, 1);
  game.update(0.1, { ...controls, fire: true });
  assert.equal(game.beams.length, 1);
  game.update(0.2, { ...controls, fire: true });
  assert.equal(game.beams.length, 2);
  game.update(0.5, controls);
  assert.equal(game.beams.length, 2);
  assert.equal(game.tanks[0].cooldown, 0);
});

test("zero elapsed time leaves movement, cooldown, beams, and clock unchanged", () => {
  const solo = {
    ...config,
    bots: { ...config.bots, count: 0 }
  };
  const game = new Game(solo, seeded(4), arena);
  const player = game.tanks[0];
  player.position = { x: 100, y: 60 };
  player.angle = 0;
  assert.equal(game.fire(player), true);
  const cooldown = player.cooldown;
  const beamLife = game.beams[0].life;
  game.update(0.1, { ...controls, forward: true, fire: true }, 0);
  assert.deepEqual(player.position, { x: 100, y: 60 });
  assert.equal(player.cooldown, cooldown);
  assert.equal(game.beams.length, 1);
  assert.equal(game.beams[0].life, beamLife);
  assert.equal(game.clock.elapsed, 0);
});

test("destroyed tanks cannot fire or earn points", () => {
  const settings = {
    ...config,
    bots: { ...config.bots, count: 1 }
  };
  const game = new Game(settings, seeded(9), arena);
  const bot = game.tanks[1];
  bot.alive = false;
  bot.respawnIn = 2;
  bot.cooldown = 0;
  assert.equal(game.fire(bot), false);
  assert.equal(bot.score, 0);
  assert.equal(bot.cooldown, 0);
  assert.equal(game.beams.length, 0);
  assert.equal(game.tanks[0].alive, true);
});

test("respawn protection counts down and is clamped at zero", () => {
  const settings = {
    ...config,
    bots: { ...config.bots, count: 1 },
    tank: { ...config.tank, spawnProtectionSeconds: 0.3 }
  };
  const game = new Game(settings, seeded(9), arena, idleBots);
  const bot = game.tanks[1];
  bot.alive = false;
  bot.respawnIn = 0;
  game.update(0.01, controls);
  assert.equal(bot.alive, true);
  assert.equal(bot.protection, 0.3);
  game.update(0.1, controls);
  assert.ok(Math.abs(bot.protection - 0.2) < 1e-6);
  game.update(0.3, controls);
  assert.equal(bot.protection, 0);
});
