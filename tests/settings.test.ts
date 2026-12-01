import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { configFields, validateConfig, type GameConfig } from "../src/config.ts";
import { configFromValues } from "../src/settings.ts";

const defaults = validateConfig(JSON.parse(readFileSync(new URL("../public/config.json", import.meta.url), "utf8")));

function valuesFor(config: GameConfig): Record<string, string> {
  const values: Record<string, string> = {};

  for (const field of configFields) {
    const section: Record<string, number> = config[field.group];
    values[`${field.group}.${field.key}`] = String(section[field.key]);
  }

  return values;
}

test("settings expose every default field exactly once", () => {
  const expected = Object.entries(defaults).flatMap(([group, values]) =>
    Object.keys(values).map((key) => `${group}.${key}`)).sort();
  const actual = configFields.map((field) => `${field.group}.${field.key}`).sort();
  assert.deepEqual(actual, expected);
  assert.equal(new Set(actual).size, actual.length);
});

test("settings round-trip defaults without changing the source", () => {
  const values = valuesFor(defaults);
  const result = configFromValues(defaults, values);
  assert.deepEqual(result, defaults);
  assert.notEqual(result, defaults);

  for (const group of [
    "match",
    "arena",
    "tank",
    "laser",
    "bots"
  ] as const) {
    assert.notEqual(result[group], defaults[group]);
  }
});

test("settings update values across sections without mutating defaults", () => {
  const values = valuesFor(defaults);
  values["arena.obstacleCount"] = "0";
  values["tank.speed"] = "200.5";
  values["laser.cooldownSeconds"] = "0.5";
  values["bots.count"] = "1";
  values["match.durationSeconds"] = "120";
  const updated = configFromValues(defaults, values);
  assert.equal(updated.arena.obstacleCount, 0);
  assert.equal(updated.tank.speed, 200.5);
  assert.equal(updated.laser.cooldownSeconds, 0.5);
  assert.equal(updated.bots.count, 1);
  assert.equal(updated.match.durationSeconds, 120);
  assert.equal(defaults.match.durationSeconds, 0);
  assert.equal(defaults.arena.obstacleCount, 14);
  assert.equal(defaults.bots.count, 3);
});

test("settings reject missing, blank, nonnumeric, and nonfinite values", () => {
  for (const value of [
    "",
    "  ",
    "not a number",
    "Infinity"
  ]) {
    const values = valuesFor(defaults);
    values["tank.speed"] = value;
    assert.throws(() => configFromValues(defaults, values), /Forward speed/);
  }

  const values = valuesFor(defaults);
  delete values["tank.speed"];
  assert.throws(() => configFromValues(defaults, values), /Forward speed is required/);
});

test("settings reject out-of-range and fractional integer values", () => {
  for (const [name, value] of [
    [
      "bots.count",
      "-1"
    ],
    [
      "bots.count",
      "1.5"
    ],
    [
      "laser.maxBounces",
      "21"
    ],
    [
      "laser.cooldownSeconds",
      "0"
    ],
    [
      "bots.aimChance",
      "1.01"
    ],
    [
      "match.durationSeconds",
      "-1"
    ],
    [
      "match.durationSeconds",
      "3601"
    ],
    [
      "bots.tactical",
      "2"
    ]
  ]) {
    const values = valuesFor(defaults);
    values[name] = value;
    assert.throws(() => configFromValues(defaults, values), new RegExp(name.replace(".", "\\.")));
  }
});

test("settings reject inconsistent minimum and maximum pairs", () => {
  for (const [min, max, minValue, maxValue] of [
    [
      "arena.obstacleMinRadius",
      "arena.obstacleMaxRadius",
      "80",
      "40"
    ],
    [
      "arena.obstacleMinVertices",
      "arena.obstacleMaxVertices",
      "7",
      "4"
    ],
    [
      "bots.decisionMinSeconds",
      "bots.decisionMaxSeconds",
      "5",
      "1"
    ]
  ]) {
    const values = valuesFor(defaults);
    values[min] = minValue;
    values[max] = maxValue;
    assert.throws(() => configFromValues(defaults, values), /minimums/);
  }
});
