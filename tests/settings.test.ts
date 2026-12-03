import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { configFields, validateConfig, type GameConfig } from "../src/config.ts";
import { configFromValues, SettingsDialog } from "../src/settings.ts";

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
  values["arena.obstacleMinCount"] = "0";
  values["arena.obstacleMaxCount"] = "2";
  values["tank.speed"] = "200.5";
  values["laser.cooldownSeconds"] = "0.5";
  values["bots.count"] = "1";
  values["match.durationSeconds"] = "120";
  const updated = configFromValues(defaults, values);
  assert.equal(updated.arena.obstacleMinCount, 0);
  assert.equal(updated.arena.obstacleMaxCount, 2);
  assert.equal(updated.tank.speed, 200.5);
  assert.equal(updated.laser.cooldownSeconds, 0.5);
  assert.equal(updated.bots.count, 1);
  assert.equal(updated.match.durationSeconds, 120);
  assert.equal(defaults.match.durationSeconds, 0);
  assert.equal(defaults.arena.obstacleMinCount, 10);
  assert.equal(defaults.arena.obstacleMaxCount, 20);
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
      "arena.obstacleMinCount",
      "arena.obstacleMaxCount",
      "12",
      "8"
    ],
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

class FakeElement extends EventTarget {
  className = "";
  private readonly classes = new Set<string>();
  classList = {
    add: (name: string) => this.classes.add(name),
    remove: (name: string) => this.classes.delete(name),
    contains: (name: string) => this.classes.has(name)
  };
  textContent = "";
  value = "";
  name = "";
  children: FakeElement[] = [];

  append(...children: FakeElement[]): void {
    this.children.push(...children);
  }

  setAttribute(): void {}
}

class FakeDialog extends EventTarget {
  open = false;

  showModal(): void {
    this.open = true;
  }

  close(): void {
    this.open = false;
    queueMicrotask(() => this.dispatchEvent(new Event("close")));
  }
}

function dialogFixture() {
  const elements = new Map([
    ["#settings-fields", new FakeElement()],
    ["#settings-error", new FakeElement()],
    ["#settings-reset", new FakeElement()],
    ["#settings-cancel", new FakeElement()],
    ["#settings-close", new FakeElement()]
  ]);
  const inputs: FakeElement[] = [];
  const formEvents = new FakeElement();
  const form = new Proxy({} as HTMLFormElement, {
    get(_target, property) {
      if (property === "querySelector") {
        return (selector: string) => elements.get(selector) ?? null;
      }
      if (property === "addEventListener") {
        return formEvents.addEventListener.bind(formEvents);
      }
      throw new Error(`Unexpected form property: ${String(property)}`);
    }
  });
  const dialog = new FakeDialog();
  const document = {
    createElement(tag: string) {
      const element = new FakeElement();
      if (tag === "input") {
        inputs.push(element);
      }
      return element;
    }
  };
  const element = (selector: string) => {
    const result = elements.get(selector);
    assert.ok(result);
    return result;
  };
  const input = (name: string) => {
    const result = inputs.find((item) => item.name === name);
    assert.ok(result);
    return result;
  };
  return { dialog, form, formEvents, document, element, input };
}

function installDocument(t: TestContext, document: ReturnType<typeof dialogFixture>["document"]): void {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", { value: document, configurable: true });
  t.after(() => {
    if (previous) {
      Object.defineProperty(globalThis, "document", previous);
    } else {
      Reflect.deleteProperty(globalThis, "document");
    }
  });
}

test("settings dialog rejects incomplete markup", () => {
  const form = new Proxy({} as HTMLFormElement, { get: () => () => null });
  assert.throws(() => new SettingsDialog({} as HTMLDialogElement, form, defaults, () => {}, () => {}),
    /Settings dialog is incomplete/);
});

test("settings dialog reports errors, restores defaults, and applies corrected values", (t) => {
  const fixture = dialogFixture();
  installDocument(t, fixture.document);
  const applied: GameConfig[] = [];
  let closed = 0;
  const settings = new SettingsDialog(fixture.dialog as HTMLDialogElement, fixture.form,
    defaults, (config) => applied.push(config), () => closed++);
  const current = { ...defaults, bots: { ...defaults.bots, count: 1 } };
  const bots = fixture.input("bots.count");
  const error = fixture.element("#settings-error");
  settings.show(current);
  assert.equal(bots.value, "1");

  bots.value = "";
  fixture.formEvents.dispatchEvent(new Event("submit", { cancelable: true }));
  assert.match(error.textContent, /Bot count is required/);
  assert.equal(error.classList.contains("hidden"), false);
  assert.equal(fixture.dialog.open, true);
  assert.equal(applied.length, 0);

  fixture.element("#settings-reset").dispatchEvent(new Event("click"));
  assert.equal(bots.value, String(defaults.bots.count));
  assert.equal(error.classList.contains("hidden"), true);
  bots.value = "2";
  fixture.formEvents.dispatchEvent(new Event("submit", { cancelable: true }));
  assert.equal(applied[0].bots.count, 2);
  assert.equal(fixture.dialog.open, false);
  assert.equal(closed, 1);
});

test("settings dialog keeps failed application open and invokes close once per closure", async (t) => {
  const fixture = dialogFixture();
  installDocument(t, fixture.document);
  let closed = 0;
  const settings = new SettingsDialog(fixture.dialog as HTMLDialogElement, fixture.form,
    defaults, () => { throw new Error("Cannot start match"); }, () => closed++);
  settings.show(defaults);
  fixture.formEvents.dispatchEvent(new Event("submit", { cancelable: true }));
  assert.equal(fixture.element("#settings-error").textContent, "Cannot start match");
  assert.equal(fixture.dialog.open, true);

  const cancel = new Event("cancel", { cancelable: true });
  fixture.dialog.dispatchEvent(cancel);
  assert.equal(cancel.defaultPrevented, true);
  assert.equal(closed, 1);
  settings.show(defaults);
  await Promise.resolve();
  assert.equal(fixture.dialog.open, true);
  assert.equal(closed, 1);
  assert.equal(fixture.element("#settings-error").classList.contains("hidden"), true);

  fixture.dialog.close();
  await Promise.resolve();
  assert.equal(closed, 2);
  fixture.element("#settings-close").dispatchEvent(new Event("click"));
  assert.equal(closed, 2);
});
