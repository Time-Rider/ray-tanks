import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validateConfig } from "../src/config.ts";
import type { Arena } from "../src/arena.ts";
import type { LaserTarget } from "../src/laser.ts";
import { edges, type Vector } from "../src/geometry.ts";
import { Game, type Shot } from "../src/game.ts";
import { registerBrain } from "../src/bots/modules.ts";
import { IDLE } from "../src/bots/types.ts";
import { BUILT_IN_CRATES } from "../src/crates/modules.ts";
import { modifierFrom } from "../src/crates/modifiers.ts";
import {
  firecracker, BOUNCE_BLAST_SECONDS, BOUNCE_BLAST_SIZE, FINAL_BLAST_SECONDS, FINAL_BLAST_SIZE
} from "../src/crates/kinds/firecracker.ts";
import { microbeam, MICROBEAM } from "../src/crates/kinds/microbeam.ts";
import { skew, MIN_WALL_DEGREES, SKEW_DEGREES } from "../src/crates/kinds/skew.ts";
import { trident, TRIDENT_SPREAD } from "../src/crates/kinds/trident.ts";
import { megabeam, BEAM_WIDTH } from "../src/crates/kinds/megabeam.ts";
import { twinBeam, TWIN_OFFSET } from "../src/crates/kinds/twin-beam.ts";
import { cloak } from "../src/crates/kinds/cloak.ts";
import { ballast, BALLAST } from "../src/crates/kinds/ballast.ts";
import { jammedAim, JAM_DEGREES } from "../src/crates/kinds/jammed-aim.ts";
import { overclock, OVERCLOCK } from "../src/crates/kinds/overclock.ts";
import { overheat, OVERHEAT } from "../src/crates/kinds/overheat.ts";
import { mirrorHull } from "../src/crates/kinds/mirror-hull.ts";
import { shield } from "../src/crates/kinds/shield.ts";
import { sight } from "../src/crates/kinds/sight.ts";
import { turbo, TURBO } from "../src/crates/kinds/turbo.ts";
import { CLOAK_FADE_SECONDS } from "../src/crates/modifiers.ts";
import { drawGuards, drawHeldModifier } from "../src/crates/render.ts";
import type { CrateModule } from "../src/crates/types.ts";
import { canSee, FULL_VISION } from "../src/bots/perception.ts";
import { FULL_VISIBILITY } from "../src/game-modes/perception.ts";
import { drawBeams, drawExplosions, drawTanks } from "../src/render.ts";
import { recordingContext } from "./canvas-helpers.ts";

registerBrain({ id: "test-idle", name: "Idle (test)", description: "Does nothing.", usesPersonality: false, create: () => ({ update: () => IDLE }) });

const defaults = validateConfig(JSON.parse(readFileSync(new URL("../public/config.json", import.meta.url), "utf8")));
const RADIUS = defaults.tank.radius;

function seeded(seed: number): () => number {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
}

function arena(obstacles: Vector[][] = []): Arena {
  const boundary = [{ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 1000, y: 600 }, { x: 0, y: 600 }];
  return { width: 1000, height: 600, boundary, obstacles, walls: [boundary, ...obstacles].flatMap(edges) };
}

/**
 * Puts tanks where `positions` say (the first is the shooter, facing right at `angle`), gives the shooter `kind`'s
 * modifier (or none), and fires once.
 */
function fireWith(kind: CrateModule | null, positions: Vector[], options: {
  bounces?: number; angle?: number; obstacles?: Vector[][]; held?: Record<number, CrateModule>;
} = {}) {
  const config = validateConfig({
    ...defaults,
    tank: { ...defaults.tank, spawnProtectionSeconds: 0 },
    laser: { ...defaults.laser, maxBounces: options.bounces ?? 1 },
    bots: { ...defaults.bots, count: positions.length - 1, algorithm: "test-idle", adaptive: false },
    crates: { ...defaults.crates, enabled: false, effectShots: 3 }
  });
  const game = new Game(config, seeded(1), arena(options.obstacles));
  positions.forEach((position, index) => {
    const tank = game.tanks[index];
    tank.position = { ...position };
    tank.angle = index === 0 ? options.angle ?? 0 : 0;
    tank.cooldown = 0;
    tank.protection = 0;
  });
  const shooter = game.tanks[0];

  if (kind) {
    shooter.modifier = modifierFrom(kind, config.crates);
  }

  for (const [index, held] of Object.entries(options.held ?? {})) {
    game.tanks[Number(index)].modifier = modifierFrom(held, config.crates);
  }

  const shots: Shot[] = [];
  game.onShot((shot) => shots.push(shot));
  assert.equal(game.fire(shooter), true);
  assert.equal(shots.length, 1);
  return { game, shot: shots[0], alive: game.tanks.map((tank) => tank.alive), score: shooter.score,
    scores: game.tanks.map((tank) => tank.score) };
}

test("the built-in firing crates are good, last a number of shots, and replace the shot", () => {
  const firing = [firecracker, megabeam, twinBeam, trident];

  for (const kind of firing) {
    assert.ok(BUILT_IN_CRATES.includes(kind), kind.id);
    assert.equal(kind.effect, "good", kind.id);
    assert.equal(kind.lasts, "shots", kind.id);
    assert.equal(typeof kind.fire, "function", kind.id);
  }

  assert.equal(new Set(firing.map((kind) => kind.symbol)).size, firing.length, "each has its own symbol");
  // Each one uses up a shot, like any shot-limited modifier.
  const { game } = fireWith(twinBeam, [{ x: 100, y: 300 }, { x: 100, y: 500 }]);
  assert.equal(game.tanks[0].modifier?.left, 2);
});

test("without a modifier, one thin beam stops at the first tank", () => {
  const { shot, alive, score, game } = fireWith(null, [{ x: 100, y: 300 }, { x: 300, y: 300 }, { x: 500, y: 300 }]);
  assert.deepEqual(alive, [true, false, true]);
  assert.deepEqual(shot.hitIds, [1]);
  assert.equal(score, 1);
  assert.equal(shot.beams.length, 1);
  assert.equal(game.beams[0].radius ?? 0, 0);
  assert.deepEqual(game.explosions, []);
});

test("Firecracker explodes at every bounce, and bigger where the beam ends", () => {
  // Straight to the right wall (a bounce), back to the left wall (the end).
  const positions = [
    { x: 100, y: 300 },
    { x: 970, y: 335 }, // within the bounce explosion's reach
    { x: 965, y: 345 }, // just beyond it
    { x: 35, y: 340 } // within the final, bigger explosion's reach, beyond a bounce-sized one
  ];
  const { alive, game, shot } = fireWith(firecracker, positions, { bounces: 1 });
  assert.deepEqual(alive, [true, false, true, false]);
  assert.deepEqual([...shot.hitIds].sort(), [1, 3]);
  assert.deepEqual(game.explosions.map((blast) => [Math.round(blast.position.x) + 0, blast.radius, blast.duration]),
    [[1000, RADIUS * BOUNCE_BLAST_SIZE, Math.max(defaults.laser.visibleSeconds, BOUNCE_BLAST_SECONDS)],
      [0, RADIUS * FINAL_BLAST_SIZE, Math.max(defaults.laser.visibleSeconds, FINAL_BLAST_SECONDS)]]);
  assert.ok(BOUNCE_BLAST_SIZE < FINAL_BLAST_SIZE && BOUNCE_BLAST_SECONDS < FINAL_BLAST_SECONDS);
});

test("Firecracker explodes where the beam ends and destroys the tanks it touches, but not the shooter", () => {
  const reach = RADIUS * FINAL_BLAST_SIZE + RADIUS;
  // On a tank: the tank hit and a neighbour beside it, not one farther away.
  const onTank = fireWith(firecracker, [{ x: 100, y: 300 }, { x: 500, y: 300 }, { x: 470, y: 338 }, { x: 400, y: 400 }]);
  assert.deepEqual(onTank.alive, [true, false, false, true]);
  assert.deepEqual([...onTank.shot.hitIds].sort(), [1, 2]);
  assert.equal(onTank.score, 2);
  assert.equal(onTank.game.explosions.length, 1);
  assert.deepEqual(onTank.game.explosions[0].position, { x: 480, y: 300 }, "where the beam struck the tank");
  assert.equal(onTank.game.explosions[0].radius, RADIUS * FINAL_BLAST_SIZE);

  // On the last wall: a tank near the impact, off the beam's line, but not one farther along the wall.
  const onWall = fireWith(firecracker, [{ x: 900, y: 300 }, { x: 978, y: 332 }, { x: 978, y: 200 }]);
  assert.deepEqual(onWall.alive, [true, false, true]);
  assert.deepEqual(onWall.shot.hitIds, [1]);
  // No self-damage: the shooter is within the explosion's reach but survives.
  const close = fireWith(firecracker, [{ x: 1000 - reach + 5, y: 300 }, { x: 100, y: 100 }]);
  assert.deepEqual(close.alive, [true, true]);
  assert.deepEqual(close.shot.hitIds, []);

  // A wall shelters a tank behind it.
  const slab = [{ x: 500, y: 200 }, { x: 510, y: 200 }, { x: 510, y: 400 }, { x: 500, y: 400 }];
  const sheltered = fireWith(firecracker, [{ x: 100, y: 300 }, { x: 535, y: 300 }, { x: 478, y: 330 }], { obstacles: [slab] });
  assert.deepEqual(sheltered.alive, [true, true, false], "the tank in front is caught, the one behind the slab is not");

  // The explosion fades away.
  onTank.game.update(1, { forward: false, backward: false, left: false, right: false, fire: false });
  assert.deepEqual(onTank.game.explosions, []);
});

test("Megabeam hits tanks its width touches, which a normal beam misses", () => {
  const reach = RADIUS + RADIUS * BEAM_WIDTH;
  const positions = [{ x: 100, y: 300 }, { x: 500, y: 300 + reach - 1 }, { x: 700, y: 300 - reach - 1 }];
  assert.deepEqual(fireWith(null, positions).alive, [true, true, true]);
  const { alive, game, shot } = fireWith(megabeam, positions);
  assert.deepEqual(alive, [true, false, true]);
  assert.deepEqual(shot.hitIds, [1]);
  assert.equal(game.beams[0].radius, RADIUS * BEAM_WIDTH, "drawn as wide as it reaches");
});

test("Twin beam fires two parallel beams, which can destroy two tanks", () => {
  const offset = RADIUS * TWIN_OFFSET;
  // Each tank is within reach of one beam only (18 from it), beyond a normal beam's reach of the middle line.
  assert.ok(offset + 18 > RADIUS);
  const positions = [{ x: 100, y: 300 }, { x: 500, y: 300 - offset - 18 }, { x: 700, y: 300 + offset + 18 }];
  assert.deepEqual(fireWith(null, positions).alive, [true, true, true], "a normal beam passes between them");
  const { alive, shot, game, score } = fireWith(twinBeam, positions);
  assert.deepEqual(alive, [true, false, false]);
  assert.equal(score, 2);
  assert.equal(shot.beams.length, 2);
  assert.equal(game.beams.length, 2);
  assert.deepEqual(shot.beams.map((beam) => beam[0].y).sort((a, b) => a - b), [300 - offset, 300 + offset]);

  // A tank straight ahead is hit by both beams but destroyed (and scored) once.
  const ahead = fireWith(twinBeam, [{ x: 100, y: 300 }, { x: 500, y: 300 }]);
  assert.deepEqual(ahead.shot.hitIds, [1]);
  assert.equal(ahead.score, 1);
});

/** A shot fired by calling a crate's firing directly, with the random numbers fixed at `value`. */
function fireDirect(kind: CrateModule, origin: Vector, angle: number, targets: LaserTarget[], bounces: number, value = 0.5) {
  const boundary = [{ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 1000, y: 600 }, { x: 0, y: 600 }];
  const fire = kind.fire;
  assert.ok(fire);
  return fire({
    shooterId: 0, origin, direction: { x: Math.cos(angle), y: Math.sin(angle) }, walls: edges(boundary),
    targets: [{ id: 0, position: origin, radius: RADIUS }, ...targets], maxBounces: bounces, tankRadius: RADIUS,
    random: () => value
  });
}

const heading = (points: readonly Vector[]) => Math.atan2(points[1].y - points[0].y, points[1].x - points[0].x);
const turnBetween = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b))) * 180 / Math.PI;

test("Trident splits where the beam first strikes a wall: the middle beam bounces on, the sides stop at the next wall", () => {
  // Straight at the right wall; the proper bounce is straight back.
  const volley = fireDirect(trident, { x: 100, y: 300 }, 0, [], 3, 0.5);
  assert.equal(volley.beams.length, 4, "the beam to the wall, then three");
  const [, ...split] = volley.beams;
  const middle = split.find((beam) => turnBetween(heading(beam.points), Math.PI) < 1e-6);
  assert.ok(middle);
  assert.equal(middle.points.length, 4, "the middle beam bounces twice more");
  const sides = split.filter((beam) => beam !== middle);
  assert.ok(sides.every((beam) => beam.points.length === 2), "the side beams stop at the next wall");
  // The sides turn by the same angle, each its own way, within the range (here its middle, with random 0.5).
  const turns = sides.map((beam) => turnBetween(heading(beam.points), Math.PI));
  assert.ok(Math.abs(turns[0] - turns[1]) < 1e-6);
  assert.ok(Math.abs(turns[0] - (TRIDENT_SPREAD[0] + TRIDENT_SPREAD[1]) / 2) < 1e-6);
  assert.ok(Math.abs(heading(sides[0].points) - heading(sides[1].points)) > 1, "to either side");

  // The angle is random, within the range, for each shot.
  for (const value of [0, 0.999]) {
    const [, side] = fireDirect(trident, { x: 100, y: 300 }, 0, [], 3, value).beams; // After the beam to the wall.
    const turn = turnBetween(heading(side.points), Math.PI);
    assert.ok(turn >= TRIDENT_SPREAD[0] - 1e-6 && turn <= TRIDENT_SPREAD[1] + 1e-6, `${turn}°`);
  }

  assert.equal(trident.effect, "good");
  assert.equal(trident.lasts, "shots");
});

test("Trident also splits on the tank it destroys; mirrors and shields turn it without splitting it", () => {
  // Head-on at a tank: it is destroyed, and the three beams fly back from it, past the shooter (who is safe).
  const spread = (TRIDENT_SPREAD[0] + TRIDENT_SPREAD[1]) / 2 * Math.PI / 180;
  const hitAt = { x: 480, y: 300 };
  const beside = { x: hitAt.x - 300 * Math.cos(spread), y: hitAt.y + 300 * Math.sin(spread) };
  const volley = fireDirect(trident, { x: 100, y: 300 }, 0,
    [{ id: 1, position: { x: 500, y: 300 }, radius: RADIUS }, { id: 2, position: beside, radius: RADIUS }], 3);
  assert.equal(volley.beams.length, 4);
  assert.deepEqual(volley.beams.flatMap((beam) => beam.hits).map((hit) => hit.id).sort(), [1, 2],
    "the tank struck, and one a side beam reaches");
  assert.ok(volley.beams.slice(1).every((beam) => beam.hits.every((hit) => hit.id !== 1)), "not struck twice");

  // A mirror turns the beam aside, unsplit; it splits at the wall it then reaches.
  const turned = fireDirect(trident, { x: 100, y: 300 - RADIUS * Math.SQRT1_2 }, 0,
    [{ id: 1, position: { x: 500, y: 300 }, radius: RADIUS, deflect: "mirror" }], 3);
  assert.equal(turned.beams.length, 4);
  assert.equal(turned.beams[0].deflections?.length, 1);
  assert.equal(Math.round(turned.beams[0].points.at(-1)?.y ?? -1), 0, "it splits at the top wall");
  // A shield stops it dead: no split.
  const stopped = fireDirect(trident, { x: 100, y: 300 }, 0, [{ id: 1, position: { x: 500, y: 300 }, radius: RADIUS, shield: true }], 3);
  assert.equal(stopped.beams.length, 1);
  assert.deepEqual(stopped.beams[0].hits, [{ id: 1, by: 0 }]);
});

test("Microbeam only destroys a tank it passes close to the middle of, and is drawn thin", () => {
  const close = RADIUS * MICROBEAM - 1;
  const near = RADIUS * MICROBEAM + 1;
  assert.deepEqual(fireWith(microbeam, [{ x: 100, y: 300 }, { x: 500, y: 300 + close }]).alive, [true, false]);
  assert.deepEqual(fireWith(null, [{ x: 100, y: 300 }, { x: 500, y: 300 + near }]).alive, [true, false], "a normal beam hits");
  const { alive, game } = fireWith(microbeam, [{ x: 100, y: 300 }, { x: 500, y: 300 + near }]);
  assert.deepEqual(alive, [true, true], "a microbeam misses");
  assert.equal(game.beams[0].thin, true);
  assert.equal(microbeam.effect, "bad");
  assert.equal(microbeam.lasts, "shots");
});

test("Skew bends each bounce 10–20° to a random side, never along or into the wall; direct shots are unaffected", () => {
  const random = seeded(11);
  const normal = { x: -1, y: 0 };
  const offs: number[] = [];

  for (let index = 0; index < 400; index++) {
    // Proper bounces from head-on to glancing.
    const proper = { x: -Math.cos((index % 90) * Math.PI / 180), y: Math.sin((index % 90) * Math.PI / 180) };
    const bent = skew.bounce?.(proper, normal, random);
    assert.ok(bent);
    assert.ok(Math.abs(Math.hypot(bent.x, bent.y) - 1) < 1e-9);
    assert.ok(bent.x * normal.x + bent.y * normal.y >= Math.sin(MIN_WALL_DEGREES * Math.PI / 180) - 1e-9, "off the wall");
    const off = Math.atan2(proper.x * bent.y - proper.y * bent.x, proper.x * bent.x + proper.y * bent.y) * 180 / Math.PI;

    if (index % 90 < 90 - SKEW_DEGREES[1] - MIN_WALL_DEGREES) {
      // Clear of the wall, the turn is as drawn.
      assert.ok(Math.abs(off) >= SKEW_DEGREES[0] - 1e-9 && Math.abs(off) <= SKEW_DEGREES[1] + 1e-9, `${off}°`);
      offs.push(off);
    }
  }

  assert.ok(offs.some((off) => off > 0) && offs.some((off) => off < 0), "both sides");

  // A bank shot that a normal beam lands goes astray; the bend sparks where it happened.
  const angle = Math.atan2(200, 800);
  const positions = [{ x: 200, y: 100 }, { x: 600, y: 400 }];
  assert.deepEqual(fireWith(null, positions, { bounces: 1, angle }).alive, [true, false]);
  const bank = fireWith(skew, positions, { bounces: 1, angle });
  assert.deepEqual(bank.alive, [true, true]);
  const spark = bank.game.explosions.find((effect) => effect.kind === "skew");
  assert.ok(spark?.ideal && spark.actual);
  assert.equal(Math.round(spark.position.x), 1000);
  assert.ok(Math.abs(spark.ideal.x + 800 / Math.hypot(800, 200)) < 1e-9, "the proper bounce is remembered");
  // Direct shots are unaffected.
  assert.deepEqual(fireWith(skew, [{ x: 100, y: 300 }, { x: 500, y: 300 }]).alive, [true, false]);
  assert.equal(skew.effect, "bad");
});

test("wide beams and explosions are drawn", () => {
  const { context, calls } = recordingContext();
  const widths: number[] = [];
  const recorder = new Proxy(context, {
    set(target, property, value) {
      if (property === "lineWidth") {
        widths.push(value);
      }

      return Reflect.set(target, property, value);
    }
  });
  drawBeams(recorder, [
    { points: [{ x: 0, y: 0 }, { x: 10, y: 0 }], color: "#fff", life: 1, duration: 1 },
    { points: [{ x: 0, y: 0 }, { x: 10, y: 0 }], color: "#fff", life: 1, duration: 1, radius: 12 }
  ]);
  assert.deepEqual(widths, [7, 2, 24, 12 * 0.7]);
  widths.length = 0;
  drawBeams(recorder, [{ points: [{ x: 0, y: 0 }, { x: 10, y: 0 }], color: "#fff", life: 1, duration: 1, thin: true }]);
  assert.deepEqual(widths, [3, 1], "a thin beam");
  const skewed = recordingContext();
  drawExplosions(skewed.context, [{ kind: "skew", position: { x: 5, y: 6 }, radius: 20, color: "#f00", life: 0.3, duration: 0.7,
    ideal: { x: -1, y: 0 }, actual: { x: -Math.cos(0.3), y: Math.sin(0.3) } }]);
  assert.ok(skewed.calls.some((call) => call.method === "setLineDash"), "a dashed ghost of the proper bounce");
  assert.ok(skewed.calls.some((call) => call.method === "arc"), "a wedge between the two");
  drawExplosions(context, [{ position: { x: 5, y: 6 }, radius: 20, color: "#f00", life: 0.25, duration: 0.5 }]);
  assert.ok(calls.some((call) => call.method === "arc" && call.args[0] === 5 && call.args[1] === 6));
});

const idle = { forward: false, backward: false, left: false, right: false, fire: false };

test("the built-in lasting-time good crates", () => {
  for (const kind of [sight, shield, mirrorHull, turbo, cloak]) {
    assert.ok(BUILT_IN_CRATES.includes(kind), kind.id);
    assert.equal(kind.effect, "good", kind.id);
    assert.equal(kind.lasts, "seconds", kind.id);
    assert.equal(kind.fire, undefined, `${kind.id} does not change the shot`);
  }
});

test("Shield takes the next shot whole, beams and explosions alike, and is destroyed", () => {
  const { alive, shot, score, game } = fireWith(twinBeam, [{ x: 100, y: 300 }, { x: 500, y: 300 }], { held: { 1: shield } });
  assert.deepEqual(alive, [true, true], "both beams of the twin shot are stopped");
  assert.deepEqual(shot.hitIds, []);
  assert.deepEqual(shot.shieldedIds, [1]);
  assert.equal(score, 0);
  assert.equal(game.tanks[1].modifier, null, "destroyed");
  assert.ok(shot.beams.every((points) => points.length === 2), "each beam stopped on the shield, no bouncing");
  assert.ok(game.explosions.some((effect) => effect.kind === "shield"), "it flares as it goes");
  const guard = game.explosions.filter((effect) => effect.kind === "guard");
  assert.equal(guard.length, 1, "shown once, whatever the number of beams");
  assert.equal(guard[0].guard, shield);
  assert.equal(guard[0].followId, 1);
  // The next shot destroys it.
  game.tanks[0].cooldown = 0;
  game.fire(game.tanks[0]);
  assert.equal(game.tanks[1].alive, false);

  // It stops explosions, and a firecracker stopped on it does not explode there.
  const blast = fireWith(firecracker, [{ x: 100, y: 300 }, { x: 500, y: 300 }, { x: 470, y: 338 }], { held: { 2: shield } });
  assert.deepEqual(blast.alive, [true, false, true]);
  const stopped = fireWith(firecracker, [{ x: 100, y: 300 }, { x: 500, y: 300 }, { x: 470, y: 338 }], { held: { 1: shield } });
  assert.deepEqual(stopped.alive, [true, true, true]);
  assert.equal(stopped.game.explosions.filter((effect) => (effect.kind ?? "fire") === "fire").length, 0, "no explosion");
});

test("Mirror hull bounces beams back; the bounced beam belongs to the mirror", () => {
  // Head-on: the beam comes straight back and destroys its shooter; the mirror scores.
  const back = fireWith(null, [{ x: 100, y: 300 }, { x: 500, y: 300 }], { held: { 1: mirrorHull } });
  assert.deepEqual(back.alive, [false, true]);
  assert.deepEqual(back.shot.hits, [{ id: 0, by: 1 }]);
  assert.deepEqual(back.scores, [0, 1]);
  const guard = back.game.explosions.find((effect) => effect.kind === "guard");
  assert.equal(guard?.guard, mirrorHull, "the mirror shows while the beam does");

  // A firecracker turned back explodes on its shooter, for the mirror.
  const burnt = fireWith(firecracker, [{ x: 100, y: 300 }, { x: 500, y: 300 }], { held: { 1: mirrorHull } });
  assert.deepEqual(burnt.alive, [false, true]);
  assert.deepEqual(burnt.scores, [0, 1]);

  // Wide and thin beams bounce off at the mirror's full size (a wide one at its edge).
  const thinBounce = fireWith(microbeam, [{ x: 100, y: 300 }, { x: 500, y: 300 }], { held: { 1: mirrorHull } });
  assert.equal(Math.round(thinBounce.shot.beams[0][1].x), 500 - RADIUS);
  const wideBounce = fireWith(megabeam, [{ x: 100, y: 300 }, { x: 500, y: 300 }], { held: { 1: mirrorHull } });
  assert.equal(Math.round(wideBounce.shot.beams[0][1].x), Math.round(500 - RADIUS - RADIUS * BEAM_WIDTH));

  // The mirror's own shots are normal.
  const own = fireWith(mirrorHull, [{ x: 100, y: 300 }, { x: 500, y: 300 }]);
  assert.deepEqual(own.alive, [true, false]);
});

test("a mirror or shield a beam bounced off is drawn on its tank while the beam shows", () => {
  const { game } = fireWith(null, [{ x: 100, y: 300 }, { x: 500, y: 300 }], { held: { 1: shield } });
  const { context, calls } = recordingContext();
  drawGuards(context, game, game.explosions);
  assert.ok(calls.some((call) => call.method === "arc" && call.args[0] === 500 && call.args[1] === 300), "the shield bubble");
  // It follows the tank.
  game.tanks[1].position = { x: 520, y: 310 };
  const moved = recordingContext();
  drawGuards(moved.context, game, game.explosions);
  assert.ok(moved.calls.some((call) => call.method === "arc" && call.args[0] === 520 && call.args[1] === 310));
});

test("Turbo makes its tank drive and turn faster", () => {
  const run = (kind: CrateModule | null, controls: typeof idle) => {
    const config = validateConfig({
      ...defaults,
      bots: { ...defaults.bots, count: 0, adaptive: false },
      crates: { ...defaults.crates, enabled: false, effectSeconds: 10 }
    });
    const game = new Game(config, seeded(1), arena());
    const tank = game.tanks[0];
    tank.position = { x: 200, y: 300 };
    tank.angle = 0;
    tank.modifier = kind && modifierFrom(kind, config.crates);
    game.update(1, controls);
    return tank;
  };
  const normal = run(null, { ...idle, forward: true });
  const fast = run(turbo, { ...idle, forward: true });
  assert.ok(Math.abs((normal.position.x - 200) - defaults.tank.speed) < 1e-6);
  assert.ok(Math.abs((fast.position.x - 200) - defaults.tank.speed * TURBO.drive) < 1e-6);
  assert.ok(Math.abs(run(turbo, { ...idle, right: true }).angle - defaults.tank.turnSpeed * TURBO.turn) < 1e-6);
});

test("Cloak hides its tank from bots and screens until it gives itself away", () => {
  const config = validateConfig({
    ...defaults,
    tank: { ...defaults.tank, spawnProtectionSeconds: 0 },
    bots: { ...defaults.bots, count: 2, algorithm: "test-idle", adaptive: false },
    crates: { ...defaults.crates, enabled: false, effectSeconds: 30 }
  });
  const game = new Game(config, seeded(1), arena());
  const [player, bot, other] = game.tanks;
  player.position = { x: 100, y: 300 };
  bot.position = { x: 300, y: 500 };
  other.position = { x: 800, y: 100 };
  bot.modifier = modifierFrom(cloak, config.crates);
  game.update(0.05, idle);
  assert.equal(bot.seen, 0);
  assert.equal(player.seen, 1);
  assert.equal(canSee(FULL_VISION, player.position, bot, [], game.time), false, "bots cannot see it");
  const { context, calls } = recordingContext();
  drawTanks(context, game.tanks, RADIUS, { cooldownSeconds: 3, respawnSeconds: 2.5 });
  assert.equal(calls.some((call) => call.method === "fillText" && call.args[0] === bot.name), false, "nor can the player");

  // Firing gives it away for the beam reveal time, then it fades out.
  bot.cooldown = 0;
  bot.angle = -Math.PI / 2;
  game.fire(bot);
  assert.equal(bot.seen, 1);
  game.update(config.fog.revealSeconds - 0.1, idle);
  assert.equal(bot.seen, 1);
  game.update(0.1 + CLOAK_FADE_SECONDS / 2, idle);
  assert.ok(bot.seen > 0 && bot.seen < 1, "fading");
  game.update(CLOAK_FADE_SECONDS, idle);
  assert.equal(bot.seen, 0);

  // So does a beam passing close by, like beams clearing the fog.
  other.cooldown = 0;
  // Its path passes just clear of the tank, within the reveal width.
  assert.ok(RADIUS + 2 < config.fog.revealWidth / 2);
  other.position = { x: 300 + RADIUS + 2, y: 100 };
  other.angle = Math.PI / 2;
  game.fire(other);
  assert.equal(bot.alive, true);
  assert.equal(bot.seen, 1);
  game.update(config.fog.revealSeconds + CLOAK_FADE_SECONDS + 0.1, idle);
  assert.equal(bot.seen, 0);

  // So does bumping into a tank: both are given away.
  player.position = { x: 300 - 2 * RADIUS - 1, y: 500 };
  player.angle = 0;
  game.update(0.1, { ...idle, forward: true });
  assert.equal(bot.seen, 1);
  game.update(config.fog.revealSeconds + CLOAK_FADE_SECONDS + 0.1, idle);

  // The player's own cloaked tank is a ghost on the player's screen.
  player.modifier = modifierFrom(cloak, config.crates);
  game.update(0.05, idle);
  const ghost = recordingContext();
  drawTanks(ghost.context, game.tanks, RADIUS, { cooldownSeconds: 3, respawnSeconds: 2.5 });
  assert.ok(ghost.calls.some((call) => call.method === "fillText" && call.args[0] === "▾ YOU"));
});

test("Sight shows the player where the beam goes and which visible tank it would hit; bots' sights draw nothing", () => {
  const config = validateConfig({
    ...defaults,
    laser: { ...defaults.laser, maxBounces: 1 },
    bots: { ...defaults.bots, count: 1, algorithm: "test-idle", adaptive: false },
    crates: { ...defaults.crates, enabled: false }
  });
  const game = new Game(config, seeded(1), arena());
  const [player, bot] = game.tanks;
  player.position = { x: 100, y: 300 };
  player.angle = 0;
  bot.position = { x: 600, y: 300 };
  bot.protection = 0;
  player.modifier = modifierFrom(sight, config.crates);
  const drawn = (perception = FULL_VISIBILITY) => {
    const { context, calls } = recordingContext();
    drawHeldModifier(context, game, perception);
    return calls;
  };
  const rings = (calls: ReturnType<typeof drawn>) => calls.filter((call) => call.method === "arc" && call.args[0] === 600);
  const seen = drawn();
  assert.ok(seen.some((call) => call.method === "setLineDash"), "a dashed ray");
  assert.ok(rings(seen).length, "a reticle on the tank in line");
  // A tank the player cannot see does not stop the ray, so it gives nothing away.
  const rayEnds = (calls: ReturnType<typeof drawn>) => calls.filter((call) => call.method === "lineTo").map((call) => call.args[0]);
  assert.ok(rayEnds(seen).includes(600 - RADIUS), "the ray ends on the tank");
  assert.ok(!rayEnds(seen).includes(1000));
  const hidden = drawn({ tankVisibility: (tank) => tank === bot ? 0 : 1 });
  assert.equal(rings(hidden).length, 0);
  assert.ok(rayEnds(hidden).includes(1000), "the ray goes on to the wall instead");
  // Nothing for a bot's sight.
  player.modifier = null;
  bot.modifier = modifierFrom(sight, config.crates);
  assert.deepEqual(drawn().filter((call) => call.method === "stroke"), []);
});

test("Overclock and Overheat change how long the gun takes to reload, and the reload bar follows", () => {
  for (const [kind, factor] of [[overclock, 1 / OVERCLOCK], [overheat, OVERHEAT], [null, 1]] as const) {
    const { game } = fireWith(kind, [{ x: 100, y: 300 }, { x: 100, y: 500 }]);
    const shooter = game.tanks[0];
    assert.ok(Math.abs(shooter.cooldown - defaults.laser.cooldownSeconds * factor) < 1e-9, kind?.id ?? "none");
    assert.equal(shooter.reloadSeconds, shooter.cooldown);
    // Half way through the reload, the bar is half full.
    shooter.cooldown /= 2;
    const { context, calls } = recordingContext();
    drawTanks(context, [shooter], RADIUS, { cooldownSeconds: defaults.laser.cooldownSeconds, respawnSeconds: 2.5 });
    const bar = calls.filter((call) => call.method === "fillRect");
    const [track, fill] = bar.slice(-2).map((call) => call.args[2] as number);
    assert.ok(Math.abs(fill / track - 0.5) < 1e-9, `${kind?.id ?? "none"} bar`);
  }

  assert.equal(overclock.effect, "good");
  assert.equal(overheat.effect, "bad");
});

test("Jammed aim sends each shot 3–5° off its aim, to either side", () => {
  const random = seeded(3);
  const offsets = Array.from({ length: 400 }, () => jammedAim.aim?.(random) ?? 0).map((radians) => radians * 180 / Math.PI);
  assert.ok(offsets.every((degrees) => Math.abs(degrees) >= JAM_DEGREES[0] && Math.abs(degrees) <= JAM_DEGREES[1]));
  assert.ok(offsets.some((degrees) => degrees > 0) && offsets.some((degrees) => degrees < 0), "both sides");
  assert.equal(jammedAim.effect, "bad");
  assert.equal(jammedAim.lasts, "shots");

  // A tank dead ahead, far away, is missed.
  const { alive, shot } = fireWith(jammedAim, [{ x: 100, y: 300 }, { x: 900, y: 300 }]);
  assert.deepEqual(alive, [true, true]);
  const end = shot.beams[0][1];
  const degrees = Math.abs(Math.atan2(end.y - 300, end.x - 100)) * 180 / Math.PI;
  assert.ok(degrees >= JAM_DEGREES[0] - 1e-9 && degrees <= JAM_DEGREES[1] + 1e-9, `${degrees}°`);
});

test("Ballast slows its tank, the opposite of Turbo", () => {
  const config = validateConfig({
    ...defaults,
    bots: { ...defaults.bots, count: 0, adaptive: false },
    crates: { ...defaults.crates, enabled: false, effectSeconds: 10 }
  });
  const game = new Game(config, seeded(1), arena());
  const tank = game.tanks[0];
  tank.position = { x: 200, y: 300 };
  tank.angle = 0;
  tank.modifier = modifierFrom(ballast, config.crates);
  game.update(1, { ...idle, forward: true, right: true });
  assert.ok(Math.abs(tank.angle - defaults.tank.turnSpeed * BALLAST.turn) < 1e-6);
  assert.ok(BALLAST.drive < 1 && BALLAST.turn < 1);
  assert.equal(ballast.effect, "bad");
});

test("the player's crate changes the look of the player's gun; opponents' guns give nothing away", () => {
  const config = validateConfig({ ...defaults, bots: { ...defaults.bots, count: 1, adaptive: false }, crates: { ...defaults.crates, enabled: false } });
  const game = new Game(config, seeded(1), arena());
  const [player, bot] = game.tanks;
  const shapes = (tank: typeof player) => {
    const { context, calls } = recordingContext();
    drawTanks(context, [tank], RADIUS, { cooldownSeconds: 3, respawnSeconds: 2.5 }, undefined, 1);
    return JSON.stringify(calls.map((call) => [call.method, call.args]));
  };
  const plain = shapes(player);
  const guns = BUILT_IN_CRATES.filter((kind) => kind.drawGun);
  assert.ok(guns.length >= 8);

  for (const kind of guns) {
    player.modifier = modifierFrom(kind, config.crates);
    assert.notEqual(shapes(player), plain, kind.id);
  }

  bot.position = { ...player.position };
  bot.angle = player.angle;
  const botPlain = shapes(bot);
  bot.modifier = modifierFrom(twinBeam, config.crates);
  assert.equal(shapes(bot), botPlain);
});
