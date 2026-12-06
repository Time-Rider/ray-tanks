import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validateConfig, type GameConfig } from "../src/config.ts";
import { isFree, type Arena } from "../src/arena.ts";
import { distance, edges, type Vector } from "../src/geometry.ts";
import { Game, type Controls } from "../src/game.ts";
import { registerBrain } from "../src/bots/modules.ts";
import { IDLE } from "../src/bots/types.ts";
import { BUILT_IN_CRATES, crateModule, crateModules, registerCrate, unregisterCrate } from "../src/crates/modules.ts";
import { modifierFrom, spendShot, survivingDeath, tickModifier } from "../src/crates/modifiers.ts";
import { drawCrates, modifierLabel } from "../src/crates/render.ts";
import { ModifierDisplay } from "../src/crates/modifier-display.ts";
import { CRATE_COLORS } from "../src/crates/colors.ts";
import {
  chooseContents, CRATE_GAP, crateRadius, CrateSpawner, TANK_GAP, type CrateCollector
} from "../src/crates/spawner.ts";
import type { CrateModule } from "../src/crates/types.ts";
import { drawTanks } from "../src/render.ts";
import { recordingContext } from "./canvas-helpers.ts";

registerBrain({ id: "test-idle", name: "Idle (test)", description: "Does nothing.", usesPersonality: false, create: () => ({ update: () => IDLE }) });

const defaults = validateConfig(JSON.parse(readFileSync(new URL("../public/config.json", import.meta.url), "utf8")));
const shotCrate: CrateModule = { id: "test-shots", name: "Shots (test)", description: "", effect: "good", lasts: "shots", symbol: "S" };
const timedCrate: CrateModule = { id: "test-timed", name: "Timed (test)", description: "", effect: "bad", lasts: "seconds", symbol: "T" };
const idle: Controls = { forward: false, backward: false, left: false, right: false, fire: false };

function seeded(seed: number): () => number {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
}

function box(width: number, height: number): Arena {
  const boundary = [{ x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: height }, { x: 0, y: height }];
  return { width, height, boundary, obstacles: [], walls: edges(boundary) };
}

function settings(crates: Partial<GameConfig["crates"]> = {}, bots = 1): GameConfig {
  return validateConfig({
    ...defaults,
    tank: { ...defaults.tank, spawnProtectionSeconds: 0 },
    bots: { ...defaults.bots, count: bots, algorithm: "test-idle", adaptive: false },
    crates: { ...defaults.crates, ...crates }
  });
}

/** Runs the game with idle input until a crate is lying in the arena. */
function untilCrate(game: Game): void {
  for (let step = 0; step < 2000 && !game.crates.length; step++) {
    game.update(0.05, idle);
  }

  assert.ok(game.crates.length, "a crate appeared");
}

test("crates are on by default and each built-in kind is a registered, complete module", () => {
  assert.equal(defaults.crates.enabled, true);
  assert.ok(BUILT_IN_CRATES.length > 0);
  assert.deepEqual(crateModules().map((module) => module.id), BUILT_IN_CRATES.map((module) => module.id));
  assert.equal(new Set(BUILT_IN_CRATES.map((module) => module.id)).size, BUILT_IN_CRATES.length, "unique ids");

  for (const module of BUILT_IN_CRATES) {
    assert.equal(crateModule(module.id), module);
    assert.ok(["good", "bad"].includes(module.effect), module.id);
    assert.ok(["shots", "seconds"].includes(module.lasts), module.id);
    assert.ok(module.symbol.length >= 1 && module.symbol.length <= 2, `${module.id} symbol`);
    assert.ok(module.name && module.description, module.id);
  }

  assert.throws(() => registerCrate({ ...BUILT_IN_CRATES[0] }), /already registered/);
  assert.throws(() => crateModule("no-such-crate"), /Unknown crate/);
  // A kind can be plugged in and taken out again.
  registerCrate(shotCrate);
  assert.equal(crateModules().at(-1), shotCrate);
  unregisterCrate(shotCrate.id);
  assert.equal(crateModules().includes(shotCrate), false);
});

test("luck decides whether a crate is good or bad", () => {
  const random = seeded(1);
  const kinds = [shotCrate, timedCrate];
  const draw = (luck: number) => Array.from({ length: 2000 }, () => chooseContents(kinds, luck, random)?.effect);
  assert.ok(draw(100).every((effect) => effect === "good"));
  assert.ok(draw(0).every((effect) => effect === "bad"));
  const even = draw(50).filter((effect) => effect === "good").length / 2000;
  assert.ok(even > 0.45 && even < 0.55, `even mix: ${even}`);
  const mostlyGood = draw(80).filter((effect) => effect === "good").length / 2000;
  assert.ok(mostlyGood > 0.75 && mostlyGood < 0.85, `mostly good: ${mostlyGood}`);
  // Without crates of the wanted effect, the others are used; without any, there is nothing to drop.
  assert.equal(chooseContents([shotCrate], 0, random), shotCrate);
  assert.equal(chooseContents([timedCrate], 100, random), timedCrate);
  assert.equal(chooseContents([], 50, random), null);
});

test("crates appear within the spawn interval, up to the most allowed, in free spots away from tanks, and expire", () => {
  const config = settings({ spawnMinSeconds: 2, spawnMaxSeconds: 4, maxCount: 3, lifetimeSeconds: 9 });
  const arena = box(1200, 720);
  const spawner = new CrateSpawner(config, arena, seeded(7), () => [shotCrate, timedCrate]);
  const radius = config.tank.radius;
  const tanks: CrateCollector[] = [
    { id: 0, position: { x: 100, y: 100 }, alive: true },
    { id: 1, position: { x: 1100, y: 620 }, alive: true },
    { id: 2, position: { x: 600, y: 360 }, alive: false }
  ];
  const dt = 0.05;
  const seen = new Map<number, { spawnedAt: number; gone: number | null; position: Vector }>();
  let previousSpawn = 0;
  let most = 0;

  for (let step = 1; step <= 1200; step++) {
    const time = step * dt;
    const before = spawner.crates.length;
    const pickups = spawner.update(time, dt, tanks);
    assert.deepEqual(pickups, [], "the tanks are far from every crate");
    most = Math.max(most, spawner.crates.length);

    for (const crate of spawner.crates) {
      if (!seen.has(crate.id)) {
        // Waits only run while there is room, so a full arena delays the next crate.
        const wait = time - previousSpawn;
        assert.ok(wait >= 2 - 1e-6, `crate ${crate.id} came after ${wait} s`);
        assert.ok(before < 3);
        previousSpawn = time;
        assert.equal(crate.spawnedAt, time);
        assert.equal(crate.expiresAt, time + 9);
        assert.ok(isFree(arena, crate.position, radius), "a tank fits where the crate is");
        assert.ok(tanks.every((tank) => !tank.alive || distance(tank.position, crate.position) >= radius * TANK_GAP));
        assert.ok(spawner.crates.every((other) => other === crate || distance(other.position, crate.position) >= radius * CRATE_GAP));
        seen.set(crate.id, { spawnedAt: time, gone: null, position: crate.position });
      }
    }

    for (const [id, record] of seen) {
      if (record.gone === null && !spawner.crates.some((crate) => crate.id === id)) {
        record.gone = time;
      }
    }
  }

  assert.equal(most, 3, "fills up to the most allowed, never more");
  assert.ok(seen.size >= 6, `crates keep coming as old ones expire: ${seen.size}`);

  for (const [id, record] of seen) {
    if (record.gone !== null) {
      assert.ok(Math.abs(record.gone - record.spawnedAt - 9) < dt + 1e-6, `crate ${id} lasted its lifetime`);
    }
  }

  // With no room anywhere, no crate appears and it tries again soon.
  const crowded = new CrateSpawner(settings({ spawnMinSeconds: 1, spawnMaxSeconds: 1 }), box(100, 100), seeded(3));
  assert.deepEqual(crowded.update(1, 1, [{ id: 0, position: { x: 50, y: 50 }, alive: true }]), []);
  assert.equal(crowded.crates.length, 0);
});

test("living tanks pick up the crates they touch, one each per step", () => {
  const config = settings();
  const spawner = new CrateSpawner(config, box(1200, 720), seeded(2), () => [shotCrate]);
  const [first, second] = [spawner.spawn(0, []), spawner.spawn(0, [])];
  assert.ok(first && second);
  const reach = config.tank.radius + crateRadius(config.tank.radius);
  const near = (crate: typeof first, by: number) => ({ x: crate.position.x + by, y: crate.position.y });
  // A destroyed tank on a crate, and a living one just out of reach, take nothing.
  assert.deepEqual(spawner.update(0.1, 0.1, [
    { id: 0, position: first.position, alive: false },
    { id: 1, position: near(second, reach + 0.5), alive: true }
  ]), []);
  const pickups = spawner.update(0.2, 0.1, [
    { id: 0, position: near(first, reach - 0.5), alive: true },
    { id: 1, position: second.position, alive: true }
  ]);
  assert.deepEqual(pickups.map((pickup) => [pickup.tankId, pickup.crate.id]), [[0, first.id], [1, second.id]]);
  assert.equal(spawner.crates.length, 0);
});

test("kinds of crate turned off in the settings never appear", () => {
  const kept = BUILT_IN_CRATES[1];
  const game = new Game(settings({
    spawnMinSeconds: 1, spawnMaxSeconds: 1, maxCount: 10, lifetimeSeconds: 60,
    disabled: BUILT_IN_CRATES.filter((kind) => kind !== kept).map((kind) => kind.id).concat("no-longer-a-crate")
  }), seeded(6), box(1200, 720));

  for (let step = 0; step < 200; step++) {
    game.update(0.05, idle);
  }

  assert.ok(game.crates.length >= 5);
  assert.ok(game.crates.every((crate) => crate.contents === kept));
  assert.deepEqual(defaults.crates.disabled, [], "every kind is on by default");
  // With every kind off, no crates appear at all.
  const none = new Game(settings({ spawnMinSeconds: 1, spawnMaxSeconds: 1, disabled: BUILT_IN_CRATES.map((kind) => kind.id) }),
    seeded(6), box(1200, 720));

  for (let step = 0; step < 100; step++) {
    none.update(0.05, idle);
  }

  assert.deepEqual(none.crates, []);
});

test("with crates off, none appear", () => {
  const game = new Game(settings({ enabled: false, spawnMinSeconds: 1, spawnMaxSeconds: 1 }), seeded(4), box(1200, 720));

  for (let step = 0; step < 200; step++) {
    game.update(0.05, idle);
  }

  assert.deepEqual(game.crates, []);
  assert.ok(game.tanks.every((tank) => tank.modifier === null));
});

test("a tank that drives over a crate holds its modifier in its one slot; shot modifiers run out with shots", () => {
  const game = new Game(settings({ spawnMinSeconds: 1, spawnMaxSeconds: 2, effectShots: 2 }), seeded(5), box(1200, 720),
    { crates: [shotCrate] });
  const [player, bot] = game.tanks;
  // Read afresh each time: an assertion that it is null would narrow `player.modifier` for good.
  const held = () => player.modifier;
  assert.equal(held(), null);
  untilCrate(game);
  const crate = game.crates[0];
  player.position = { ...crate.position };
  game.update(0.01, idle);
  assert.deepEqual(game.crates.map((item) => item.id).includes(crate.id), false, "the crate is taken");
  assert.deepEqual(held(), { crate: shotCrate, left: 2 });
  assert.equal(bot.modifier, null);

  // Each shot uses one up; the last one empties the slot.
  player.cooldown = 0;
  assert.equal(game.fire(player), true);
  assert.equal(held()?.left, 1);
  player.cooldown = 0;
  assert.equal(game.fire(player), true);
  assert.equal(held(), null);
});

test("timed modifiers run out while the tank lives, and a new crate replaces the modifier held", () => {
  const game = new Game(settings({ spawnMinSeconds: 1, spawnMaxSeconds: 1, effectSeconds: 3, maxCount: 2 }), seeded(8),
    box(1200, 720), { crates: [timedCrate] });
  const player = game.tanks[0];
  untilCrate(game);
  player.position = { ...game.crates[0].position };
  game.update(0.05, idle);
  assert.equal(player.modifier?.crate, timedCrate);
  assert.equal(player.modifier?.left, 3);

  for (let step = 0; step < 20; step++) {
    game.update(0.05, idle);
  }

  assert.ok(Math.abs((player.modifier?.left ?? 0) - 2) < 1e-6, "a second later, two are left");
  const held = player.modifier;
  untilCrate(game);
  player.position = { ...game.crates[0].position };
  game.update(0.05, idle);
  assert.notEqual(player.modifier, held, "one slot: the new modifier replaces the old");
  assert.ok(Math.abs((player.modifier?.left ?? 0) - 3) < 1e-6);

  for (let step = 0; step < 61; step++) {
    game.update(0.05, idle);
  }

  assert.equal(player.modifier, null, "ran out");
});

test("Reset on death decides whether a destroyed tank keeps its modifier", () => {
  for (const resetOnDeath of [true, false]) {
    const game = new Game(settings({ resetOnDeath, spawnMinSeconds: 120, spawnMaxSeconds: 120 }), seeded(9),
      box(900, 600), { crates: [timedCrate] });
    const [player, bot] = game.tanks;
    player.modifier = modifierFrom(timedCrate, game.config.crates);
    player.position = { x: 300, y: 300 };
    bot.position = { x: 100, y: 300 };
    bot.angle = 0;
    bot.cooldown = 0;
    assert.equal(game.fire(bot), true);
    assert.equal(player.alive, false);

    if (resetOnDeath) {
      assert.equal(player.modifier, null);
      continue;
    }

    // It survives, and its time does not run while the tank is destroyed.
    const left = player.modifier?.left;
    assert.ok(left);
    game.update(1, idle);
    assert.equal(player.modifier?.left, left);
  }
});

test("modifier helpers: fresh lengths, running down, and death", () => {
  const crates = { ...defaults.crates, effectShots: 3, effectSeconds: 5, resetOnDeath: false };
  assert.deepEqual(modifierFrom(shotCrate, crates), { crate: shotCrate, left: 3 });
  assert.deepEqual(modifierFrom(timedCrate, crates), { crate: timedCrate, left: 5 });
  // Time does not use up shots, and shots do not use up time.
  assert.equal(tickModifier(modifierFrom(shotCrate, crates), 10)?.left, 3);
  assert.equal(spendShot(modifierFrom(timedCrate, crates))?.left, 5);
  assert.equal(tickModifier(modifierFrom(timedCrate, crates), 5), null);
  assert.equal(spendShot({ crate: shotCrate, left: 1 }), null);
  const held = modifierFrom(timedCrate, crates);
  assert.equal(survivingDeath(held, crates), held);
  assert.equal(survivingDeath(held, { ...crates, resetOnDeath: true }), null);
});

test("the player's badge shows its modifier's symbol and shots or whole seconds left; opponents' are secret", () => {
  assert.equal(modifierLabel({ crate: shotCrate, left: 3 }), "S ×3");
  assert.equal(modifierLabel({ crate: timedCrate, left: 3 }), "T 3s");
  assert.equal(modifierLabel({ crate: timedCrate, left: 2.01 }), "T 3s");
  assert.equal(modifierLabel({ crate: timedCrate, left: 0.2 }), "T 1s");

  const game = new Game(settings({}, 2), seeded(1), box(900, 600));
  const [player, first, second] = game.tanks;
  player.modifier = { crate: shotCrate, left: 2 };
  first.modifier = { crate: timedCrate, left: 4.5 };
  second.modifier = { crate: timedCrate, left: 4.5 };
  second.alive = false;
  const { context, calls } = recordingContext();
  drawTanks(context, game.tanks, game.config.tank.radius, { cooldownSeconds: 3, respawnSeconds: 2.5 });
  const texts = calls.filter((call) => call.method === "fillText");
  const badge = (text: string) => texts.find((call) => call.args[0] === text);
  assert.ok(badge("S ×2"), "the player's badge");
  assert.equal(badge("S ×2")?.fillStyle, CRATE_COLORS.good, "green for a good modifier");
  assert.deepEqual(badge("S ×2")?.args.slice(1), [player.position.x, player.position.y + game.config.tank.radius + 20]);
  assert.equal(badge("T 5s"), undefined, "bots' modifiers are not shown");
  player.alive = false;
  const { context: after, calls: later } = recordingContext();
  drawTanks(after, game.tanks, game.config.tank.radius, { cooldownSeconds: 3, respawnSeconds: 2.5 });
  assert.equal(later.some((call) => call.method === "fillText" && call.args[0] === "S ×2"), false,
    "no badge while destroyed");
});

test("crates are drawn alike, whatever is inside, and grow in when they appear", () => {
  const crate = (id: number, contents: CrateModule) =>
    ({ id, position: { x: 100 * (id + 1), y: 100 }, contents, spawnedAt: 0, expiresAt: 20 });
  const drawn = (time: number, crates = [crate(0, shotCrate), crate(1, timedCrate)]) => {
    const { context, calls } = recordingContext();
    drawCrates(context, crates, 20, time);
    return calls;
  };
  const marks = drawn(5).filter((call) => call.method === "fillText");
  assert.deepEqual(marks.map((call) => call.args[0]), ["?", "?"]);
  const shapes = (calls: ReturnType<typeof drawn>) => calls.filter((call) => call.method === "roundRect").map((call) => call.args);
  const [good, bad] = shapes(drawn(5));
  assert.deepEqual(good.slice(2), bad.slice(2), "same size");
  assert.equal(shapes(drawn(0)).length, 0, "not yet visible the moment it appears");
  assert.ok((shapes(drawn(0.1))[0][2] as number) < (good[2] as number), "smaller while it grows");
});

/** A stand-in element with the bits the modifier display uses. */
class Part {
  textContent = "";
  title = "";
  offsetWidth = 0;
  readonly classes = new Set<string>();
  classList = {
    add: (name: string) => this.classes.add(name),
    remove: (name: string) => this.classes.delete(name),
    toggle: (name: string, force: boolean) => force ? this.classes.add(name) : this.classes.delete(name)
  };
  readonly parts: Record<string, Part>;
  constructor(parts: Record<string, Part> = {}) {
    this.parts = parts;
  }
  querySelector(selector: string): Part | null {
    return this.parts[selector] ?? null;
  }
}

test("the bar shows the player's modifier by name, with what is left, and announces changes", () => {
  const parts = { ".modifier-symbol": new Part(), ".modifier-name": new Part(), ".modifier-left": new Part() };
  const box = new Part(parts);
  box.classes.add("hidden"); // As in the page.
  const status = new Part();
  const display = new ModifierDisplay(box as unknown as HTMLElement, status as unknown as HTMLElement);
  display.update(null);
  assert.ok(box.classes.has("hidden"));
  assert.equal(status.textContent, "");

  const held = { crate: shotCrate, left: 3 };
  display.update(held);
  assert.equal(box.classes.has("hidden"), false);
  assert.ok(box.classes.has("is-new"), "it flashes as it arrives");
  assert.deepEqual([parts[".modifier-symbol"].textContent, parts[".modifier-name"].textContent, parts[".modifier-left"].textContent],
    ["S", "Shots (test)", "×3"]);
  assert.equal(status.textContent, "Modifier: Shots (test)");
  held.left = 2;
  status.textContent = "(read)";
  display.update(held);
  assert.equal(parts[".modifier-left"].textContent, "×2");
  assert.equal(status.textContent, "(read)", "the countdown is not announced");

  assert.equal(box.classes.has("is-bad"), false, "good modifiers are green");
  display.update({ crate: timedCrate, left: 2.5 });
  assert.ok(box.classes.has("is-bad"), "bad ones are red");
  assert.deepEqual([parts[".modifier-name"].textContent, parts[".modifier-left"].textContent], ["Timed (test)", "3s"]);
  assert.equal(status.textContent, "Modifier: Timed (test)");
  display.update(null);
  assert.ok(box.classes.has("hidden"));
  assert.equal(status.textContent, "Modifier ended");
  assert.throws(() => new ModifierDisplay(new Part() as unknown as HTMLElement, status as unknown as HTMLElement), /no \.modifier-symbol/);
});
