/**
 * Headless bot matches for tuning and comparing bot algorithms.
 *
 *   npm run bots -- ladder [--algorithm utility] [--levels 1,5,10] [--seeds 6] [--seconds 120]
 *   npm run bots -- duel utility:8 pursuit:8 [--seeds 10] [--seconds 90]
 *
 * Ladder: three identical bots and a player who wanders without shooting, for each level.
 * Reports how often the player dies, the bots' kill rate, accuracy and movement, and the cost.
 * Duel: two bots of each profile (algorithm:level[:distance:activity], distance and activity
 * 0–100) in one arena; reports each side's share of the kills between the two sides.
 * Matches use fixed seeds, so results are repeatable.
 */
import { readFileSync } from "node:fs";
import { validateConfig, type GameConfig } from "../src/config.ts";
import { Game, type Controls } from "../src/game.ts";
import { distance } from "../src/geometry.ts";
import { brainModules } from "../src/bots/modules.ts";
import type { BotProfile } from "../src/bots/types.ts";

const defaults = validateConfig(JSON.parse(readFileSync(new URL("../public/config.json", import.meta.url), "utf8")));

function seeded(seed: number): () => number {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
}

/** A player stand-in that drives around at random and never shoots. */
function wanderer(random: () => number): (game: Game, dt: number) => Controls {
  let timer = 0;
  let turn = 0;
  let drive = 1;
  let last: { x: number; y: number } | null = null;
  return (game, dt) => {
    const player = game.tanks[0];
    timer -= dt;

    if (last && player.alive && distance(last, player.position) < 1e-6) {
      drive = -drive;
      turn = random() < 0.5 ? -1 : 1;
      timer = 0.5;
    }

    if (timer <= 0) {
      timer = 0.5 + random() * 1.5;
      turn = random() < 0.4 ? 0 : random() < 0.5 ? -1 : 1;
      drive = random() < 0.15 ? -1 : 1;
    }

    last = { ...player.position };
    return { forward: drive > 0, backward: drive < 0, left: turn < 0, right: turn > 0, fire: false };
  };
}

interface MatchResult {
  minutes: number;
  playerDeaths: number;
  /** kills[a][b]: times bot a destroyed bot b. */
  kills: number[][];
  shots: number[];
  hits: number[];
  aliveSteps: number[];
  movingSteps: number[];
  frameMs: number[];
}

function runMatch(profiles: BotProfile[], seed: number, seconds: number, config: GameConfig = defaults): MatchResult {
  // Adaptive difficulty would change the levels being measured.
  const settings = validateConfig({ ...config, bots: { ...config.bots, count: profiles.length, adaptive: false } });
  const game = new Game(settings, seeded(seed), undefined, { botProfiles: profiles });
  const count = profiles.length;
  const result: MatchResult = {
    minutes: seconds / 60,
    playerDeaths: 0,
    kills: profiles.map(() => Array<number>(count).fill(0)),
    shots: Array<number>(count).fill(0),
    hits: Array<number>(count).fill(0),
    aliveSteps: Array<number>(count).fill(0),
    movingSteps: Array<number>(count).fill(0),
    frameMs: []
  };
  const fire = game.fire.bind(game);
  game.fire = (tank) => {
    const alive = game.tanks.map((other) => other.alive);
    const fired = fire(tank);

    if (fired && tank.id > 0) {
      result.shots[tank.id - 1]++;
      game.tanks.forEach((other, index) => {
        if (alive[index] && !other.alive) {
          result.hits[tank.id - 1]++;

          if (index === 0) {
            result.playerDeaths++;
          } else {
            result.kills[tank.id - 1][index - 1]++;
          }
        }
      });
    }

    return fired;
  };
  const player = wanderer(seeded(seed * 7 + 3));
  const dt = 1 / 60;

  for (let frame = 0; frame < seconds * 60; frame++) {
    const before = game.tanks.map((tank) => ({ ...tank.position, alive: tank.alive }));
    const controls = player(game, dt);
    const start = performance.now();
    game.update(dt, controls, dt);
    result.frameMs.push(performance.now() - start);

    for (const tank of game.tanks) {
      if (tank.id > 0 && tank.alive && before[tank.id].alive) {
        result.aliveSteps[tank.id - 1]++;

        if (distance(before[tank.id], tank.position) > 1e-6) {
          result.movingSteps[tank.id - 1]++;
        }
      }
    }
  }

  return result;
}

function parseProfile(text: string): BotProfile {
  const [algorithm, level = "5", distanceSetting = "50", activity = "50"] = text.split(":");
  return { algorithm, level: Number(level), distance: Number(distanceSetting) / 100, activity: Number(activity) / 100 };
}

function option(args: string[], name: string, fallback: string): string {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
}

function percentile(values: number[], share: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))];
}

function ladder(args: string[]): void {
  const algorithms = option(args, "algorithm", brainModules().map((module) => module.id).join(",")).split(",");
  const levels = option(args, "levels", "1,2,3,4,5,6,7,8,9,10").split(",").map(Number);
  const seeds = Number(option(args, "seeds", "6"));
  const seconds = Number(option(args, "seconds", "120"));
  const distanceSetting = Number(option(args, "distance", "50"));
  const activity = Number(option(args, "activity", "50"));
  console.log(`Ladder: 3 bots vs. a wandering player who never shoots; ${seeds} arenas x ${seconds} s each.`);
  console.log("algorithm     level  player deaths/min  bot kills/min  accuracy  moving  ms/frame (p99)");

  for (const algorithm of algorithms) {
    for (const level of levels) {
      const profile = parseProfile(`${algorithm}:${level}:${distanceSetting}:${activity}`);
      let deaths = 0;
      let hits = 0;
      let shots = 0;
      let alive = 0;
      let moving = 0;
      const frames: number[] = [];

      for (let seed = 1; seed <= seeds; seed++) {
        const result = runMatch([profile, profile, profile], seed, seconds);
        deaths += result.playerDeaths;
        hits += result.hits.reduce((sum, value) => sum + value, 0);
        shots += result.shots.reduce((sum, value) => sum + value, 0);
        alive += result.aliveSteps.reduce((sum, value) => sum + value, 0);
        moving += result.movingSteps.reduce((sum, value) => sum + value, 0);
        frames.push(...result.frameMs);
      }

      const minutes = seeds * seconds / 60;
      const botMinutes = alive / 3600;
      const mean = frames.reduce((sum, value) => sum + value, 0) / frames.length;
      console.log(`${algorithm.padEnd(13)} ${String(level).padStart(5)}  ${(deaths / minutes).toFixed(2).padStart(17)}  ` +
        `${(hits / botMinutes).toFixed(2).padStart(13)}  ${(100 * hits / Math.max(1, shots)).toFixed(0).padStart(7)}%  ` +
        `${(100 * moving / Math.max(1, alive)).toFixed(0).padStart(5)}%  ${mean.toFixed(3).padStart(8)} (${percentile(frames, 0.99).toFixed(2)})`);
    }
  }
}

function duel(args: string[]): void {
  const [first, second] = args.filter((arg, index) => !arg.startsWith("--") && !args[index - 1]?.startsWith("--"));

  if (!first || !second) {
    throw new Error("Usage: duel <algorithm:level[:distance:activity]> <algorithm:level[:distance:activity]>");
  }

  const a = parseProfile(first);
  const b = parseProfile(second);
  const seeds = Number(option(args, "seeds", "10"));
  const seconds = Number(option(args, "seconds", "90"));
  let aKills = 0;
  let bKills = 0;

  for (let seed = 1; seed <= seeds; seed++) {
    // Alternate seating so neither side always gets the same spawn points.
    const lineup = seed % 2 ? [a, b, a, b] : [b, a, b, a];
    const result = runMatch(lineup, seed, seconds);
    lineup.forEach((shooter, i) => lineup.forEach((victim, j) => {
      if (shooter === a && victim === b) {
        aKills += result.kills[i][j];
      } else if (shooter === b && victim === a) {
        bKills += result.kills[i][j];
      }
    }));
  }

  const share = aKills / Math.max(1, aKills + bKills);
  console.log(`${first} vs ${second}: ${(100 * share).toFixed(0)}% / ${(100 * (1 - share)).toFixed(0)}% of kills between them ` +
    `(${aKills}:${bKills}, ${seeds} arenas x ${seconds} s, two bots each)`);
}

const [command, ...rest] = process.argv.slice(2);

if (command === "ladder") {
  ladder(rest);
} else if (command === "duel") {
  duel(rest);
} else {
  console.log("Usage: npm run bots -- ladder [--algorithm id,id] [--levels 1,5,10] [--seeds 6] [--seconds 120]\n" +
    "       npm run bots -- duel algorithm:level algorithm:level [--seeds 10] [--seconds 90]");
  process.exitCode = command ? 1 : 0;
}
