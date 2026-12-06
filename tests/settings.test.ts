import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { configFields, configRanges, isNumberField, validateConfig, type GameConfig } from "../src/config.ts";
import { configFromValues, SettingsDialog } from "../src/settings.ts";
import { crateModules } from "../src/crates/modules.ts";

const defaults = validateConfig(JSON.parse(readFileSync(new URL("../public/config.json", import.meta.url), "utf8")));

function valuesFor(config: GameConfig): Record<string, string> {
  const values: Record<string, string> = {};

  for (const field of configFields) {
    const section: Record<string, unknown> = config[field.group];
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
      "bots.level",
      "0"
    ],
    [
      "bots.level",
      "5.5"
    ],
    [
      "bots.distance",
      "101"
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
      "bots.algorithm",
      "telepathy"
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
    contains: (name: string) => this.classes.has(name),
    toggle: (name: string, force?: boolean) => {
      const on = force ?? !this.classes.has(name);
      if (on) {
        this.classes.add(name);
      } else {
        this.classes.delete(name);
      }
      return on;
    }
  };
  textContent = "";
  value = "";
  name = "";
  type = "";
  checked = false;
  disabled = false;
  hidden = false;
  children: FakeElement[] = [];
  style = {
    properties: new Map<string, string>(),
    setProperty(name: string, value: string) {
      this.properties.set(name, value);
    }
  };

  append(...children: FakeElement[]): void {
    this.children.push(...children);
  }

  inert = false;
  tabIndex = 0;
  private readonly attributes = new Map<string, string>();

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  focus(): void {
    FakeElement.focused = this;
  }

  static focused: FakeElement | null = null;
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
  const containers: FakeElement[] = [];
  const document = {
    createElement(tag: string) {
      const element = new FakeElement();
      if (tag === "input" || tag === "select") {
        inputs.push(element);
      } else {
        containers.push(element);
      }
      return element;
    },
    createTextNode(text: string) {
      const node = new FakeElement();
      node.textContent = text;
      return node;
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
  const descendants = (root: FakeElement): FakeElement[] =>
    root.children.flatMap((child) => [child, ...descendants(child)]);
  // The slider thumbs of the field (single setting or min/max pair) holding a number box.
  const thumbs = (name: string) => {
    const box = input(name);
    const field = containers.find((item) => item.className === "settings-field" && descendants(item).includes(box));
    assert.ok(field);
    const result = descendants(field).filter((item) => item.type === "range");
    assert.ok(result.length);
    return result;
  };
  const slider = (name: string) => {
    const result = thumbs(name);
    assert.equal(result.length, 1);
    return result[0];
  };
  const fill = (name: string) => {
    const box = input(name);
    const field = containers.find((item) => item.className === "settings-field" && descendants(item).includes(box));
    const result = field && descendants(field).find((item) => item.className === "settings-slider-fill");
    assert.ok(result);
    return result.style.properties;
  };
  const field = (name: string) => {
    const box = input(name);
    const result = containers.find((item) => item.className === "settings-field" && descendants(item).includes(box));
    assert.ok(result);
    return result;
  };
  const tab = (label: string) => {
    const fields = elements.get("#settings-fields") as FakeElement;
    const result = descendants(fields).find((item) => item.getAttribute("role") === "tab" && item.textContent === label);
    assert.ok(result, label);
    return result;
  };
  const panelOf = (name: string) => {
    const fields = elements.get("#settings-fields") as FakeElement;
    const result = descendants(fields).find((item) => item.getAttribute("role") === "tabpanel" &&
      descendants(item).includes(input(name)));
    assert.ok(result, name);
    return result;
  };
  return { dialog, form, formEvents, document, element, input, slider, thumbs, fill, field, descendants, tab, panelOf };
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

test("every slider step is positive and the defaults sit exactly on a slider step", () => {
  for (const field of configFields.filter(isNumberField)) {
    const step = field.step ?? 1;
    const section: Record<string, unknown> = defaults[field.group];
    const offset = (Number(section[field.key]) - field.min) / step;
    assert.ok(step > 0 && step <= field.max - field.min, `${field.group}.${field.key} step`);
    assert.ok(!field.integer || Number.isInteger(step), `${field.group}.${field.key} integer step`);
    assert.ok(Math.abs(offset - Math.round(offset)) < 1e-9, `${field.group}.${field.key} default off-step`);
  }
});

test("settings sliders and number boxes stay in sync", (t) => {
  const fixture = dialogFixture();
  installDocument(t, fixture.document);
  const applied: GameConfig[] = [];
  const settings = new SettingsDialog(fixture.dialog as HTMLDialogElement, fixture.form,
    defaults, (config) => applied.push(config), () => {});

  for (const field of configFields.filter(isNumberField)) {
    const name = `${field.group}.${field.key}`;
    const paired = configRanges.some((range) => range.group === field.group &&
      (range.minKey === field.key || range.maxKey === field.key));
    const thumbs = fixture.thumbs(name);
    assert.equal(thumbs.length, paired ? 2 : 1, `${name} thumbs`);

    for (const thumb of thumbs) {
      assert.equal(thumb.name, "", `${name} slider must not be submitted`);
      assert.equal(Reflect.get(thumb, "min"), String(field.min));
      assert.equal(Reflect.get(thumb, "max"), String(field.max));
      assert.equal(Reflect.get(thumb, "step"), String(field.step ?? 1));
      assert.equal(Reflect.get(thumb, "tabIndex"), -1);
    }
  }

  settings.show({ ...defaults, bots: { ...defaults.bots, count: 5 } });
  const box = fixture.input("bots.count");
  const slider = fixture.slider("bots.count");
  assert.equal(slider.value, "5");

  slider.value = "9";
  slider.dispatchEvent(new Event("input"));
  assert.equal(box.value, "9");

  box.value = "2";
  box.dispatchEvent(new Event("input"));
  assert.equal(slider.value, "2");

  for (const unusable of ["", "  ", "abc", "Infinity"]) {
    box.value = unusable;
    box.dispatchEvent(new Event("input"));
    assert.equal(slider.value, "2", `slider moved for ${JSON.stringify(unusable)}`);
  }

  fixture.element("#settings-reset").dispatchEvent(new Event("click"));
  assert.equal(slider.value, String(defaults.bots.count));

  fixture.slider("laser.cooldownSeconds").value = "0.5";
  fixture.slider("laser.cooldownSeconds").dispatchEvent(new Event("input"));
  fixture.formEvents.dispatchEvent(new Event("submit", { cancelable: true }));
  assert.equal(applied[0].laser.cooldownSeconds, 0.5);
});

test("each minimum/maximum pair shares one slider scale and is checked by validation", () => {
  assert.equal(configRanges.length, 4);

  for (const range of configRanges) {
    const [low, high] = [range.minKey, range.maxKey].map((key) =>
      configFields.filter(isNumberField).find((field) => field.group === range.group && field.key === key));
    assert.ok(low && high, `${range.label} fields`);
    assert.deepEqual([low.min, low.max, low.step, low.integer, low.unit], [high.min, high.max, high.step, high.integer, high.unit],
      `${range.label} scale`);
    const values = valuesFor(defaults);
    values[`${range.group}.${range.minKey}`] = String(high.max);
    values[`${range.group}.${range.maxKey}`] = String(low.min);
    assert.throws(() => configFromValues(defaults, values), /minimums/, range.label);
  }
});

test("a two-thumb slider edits a minimum/maximum pair in either order", (t) => {
  const fixture = dialogFixture();
  installDocument(t, fixture.document);
  const applied: GameConfig[] = [];
  const settings = new SettingsDialog(fixture.dialog as HTMLDialogElement, fixture.form,
    defaults, (config) => applied.push(config), () => {});
  settings.show(defaults);
  const low = fixture.input("arena.obstacleMinCount");
  const high = fixture.input("arena.obstacleMaxCount");
  const [first, second] = fixture.thumbs("arena.obstacleMinCount");
  const fill = fixture.fill("arena.obstacleMinCount");
  assert.deepEqual([first.value, second.value], ["10", "20"]);
  assert.deepEqual([fill.get("--from"), fill.get("--to")], ["25%", "50%"]);

  // Dragging the lower thumb past the upper one swaps which is the minimum.
  first.value = "30";
  first.dispatchEvent(new Event("input"));
  assert.deepEqual([low.value, high.value], ["20", "30"]);
  assert.deepEqual([fill.get("--from"), fill.get("--to")], ["50%", "75%"]);

  // Typing moves the thumb that currently shows that end of the range.
  high.value = "36";
  high.dispatchEvent(new Event("input"));
  assert.deepEqual([first.value, second.value], ["36", "20"]);
  low.value = "";
  low.dispatchEvent(new Event("input"));
  assert.deepEqual([first.value, second.value], ["36", "20"]);
  low.value = "4";
  low.dispatchEvent(new Event("input"));
  assert.deepEqual([first.value, second.value], ["36", "4"]);
  assert.deepEqual([fill.get("--from"), fill.get("--to")], ["10%", "90%"]);

  fixture.formEvents.dispatchEvent(new Event("submit", { cancelable: true }));
  assert.equal(applied[0].arena.obstacleMinCount, 4);
  assert.equal(applied[0].arena.obstacleMaxCount, 36);

  settings.show(defaults);
  assert.deepEqual([low.value, high.value], ["10", "20"]);
  assert.deepEqual([fill.get("--from"), fill.get("--to")], ["25%", "50%"]);
});

test("bot settings offer the registered algorithms, an adaptive switch, and named slider ends", (t) => {
  const fixture = dialogFixture();
  installDocument(t, fixture.document);
  const applied: GameConfig[] = [];
  const settings = new SettingsDialog(fixture.dialog as HTMLDialogElement, fixture.form,
    defaults, (config) => applied.push(config), () => {});
  settings.show({ ...defaults, bots: { ...defaults.bots, algorithm: "pursuit", adaptive: true, level: 8 } });
  const algorithm = fixture.input("bots.algorithm");
  const parts = fixture.descendants(fixture.field("bots.algorithm"));
  const thumb = parts.find((item) => item.type === "range");
  const options = parts.filter((item) => item.value && item !== algorithm && item !== thumb);
  assert.deepEqual(options.map((option) => [option.value, option.textContent]),
    [["utility", "Utility AI"], ["random-walk", "Random"], ["pursuit", "Pursuit"]]);
  assert.equal(algorithm.value, "pursuit");
  // The choice is a slider with a stop per algorithm, with the chosen one's name in the box and its stops named.
  assert.ok(thumb);
  assert.deepEqual([Reflect.get(thumb, "min"), Reflect.get(thumb, "max"), thumb.value], ["0", "2", "2"]);
  assert.equal(thumb.getAttribute("aria-valuetext"), "Pursuit");
  assert.equal(parts.find((item) => item.className === "settings-choice-value")?.textContent, "Pursuit");
  // Adaptive difficulty is an Off/On slider.
  assert.equal(fixture.input("bots.adaptive").value, "true");
  assert.equal(fixture.slider("bots.adaptive").value, "1");
  assert.equal(fixture.descendants(fixture.field("bots.adaptive")).some((item) => item.type === "checkbox"), false);
  assert.equal(fixture.input("bots.level").value, "8");
  const scaleWords = (name: string) => fixture.descendants(fixture.field(name))
    .filter((item) => item.className === "settings-scale").flatMap((scale) => scale.children.map((end) => end.textContent));
  assert.deepEqual(scaleWords("bots.level"), ["Easiest", "Hardest"]);
  assert.deepEqual(scaleWords("bots.distance"), ["Close", "Far"]);
  assert.deepEqual(scaleWords("bots.activity"), ["Holds", "Moves"]);
  assert.deepEqual(scaleWords("bots.adaptive"), ["Off", "On"]);

  // Personality settings are dimmed and disabled for algorithms that ignore them.
  for (const name of ["bots.distance", "bots.activity"]) {
    assert.equal(fixture.field(name).classList.contains("is-irrelevant"), true, name);
    assert.equal(fixture.input(name).disabled, true, name);
    assert.ok(fixture.thumbs(name).every((thumb) => thumb.disabled), name);
  }

  assert.equal(fixture.input("bots.level").disabled, false);
  // Moving the slider to the first stop chooses Utility AI.
  thumb.value = "0";
  thumb.dispatchEvent(new Event("input"));
  assert.equal(algorithm.value, "utility");
  assert.equal(thumb.getAttribute("aria-valuetext"), "Utility AI");

  for (const name of ["bots.distance", "bots.activity"]) {
    assert.equal(fixture.field(name).classList.contains("is-irrelevant"), false, name);
    assert.equal(fixture.input(name).disabled, false, name);
  }

  fixture.slider("bots.adaptive").value = "0";
  fixture.slider("bots.adaptive").dispatchEvent(new Event("input"));
  fixture.input("bots.distance").value = "20";
  fixture.formEvents.dispatchEvent(new Event("submit", { cancelable: true }));
  assert.equal(applied[0].bots.algorithm, "utility");
  assert.equal(applied[0].bots.adaptive, false);
  assert.equal(applied[0].bots.distance, 20);
  assert.equal(applied[0].bots.level, 8);
});

test("settings convert choices and switches and reject malformed ones", () => {
  const values = valuesFor(defaults);
  values["bots.adaptive"] = "true";
  values["bots.algorithm"] = "random-walk";
  const updated = configFromValues(defaults, values);
  assert.equal(updated.bots.adaptive, true);
  assert.equal(updated.bots.algorithm, "random-walk");
  values["bots.adaptive"] = "yes";
  assert.throws(() => configFromValues(defaults, values), /Adaptive difficulty must be on or off/);
});

test("settings are split into tabs, one per category, and the dialog reopens on the last tab", (t) => {
  const fixture = dialogFixture();
  installDocument(t, fixture.document);
  const settings = new SettingsDialog(fixture.dialog as HTMLDialogElement, fixture.form, defaults, () => {}, () => {});
  const labels = ["Gameplay", "Modes", "Arena", "Tank", "Laser", "Crates", "Bots"];
  const tabs = labels.map((label) => fixture.tab(label));
  const selected = () => labels.filter((_, index) => tabs[index].getAttribute("aria-selected") === "true");
  assert.deepEqual(selected(), ["Gameplay"]);
  assert.deepEqual(tabs.map((tab) => tab.tabIndex), [0, -1, -1, -1, -1, -1, -1], "one tab stop for the tab list");
  assert.equal(fixture.panelOf("match.durationSeconds").inert, false);
  assert.equal(fixture.panelOf("controls.leaderboardSide"), fixture.panelOf("match.durationSeconds"));
  assert.equal(fixture.panelOf("fog.visionRadius").inert, true);
  assert.equal(fixture.panelOf("periscope.viewRadius"), fixture.panelOf("fog.visionRadius"));
  assert.equal(fixture.panelOf("bots.count").inert, true);
  assert.equal(fixture.panelOf("arena.obstacleMinCount"), fixture.panelOf("arena.width"));
  assert.equal(fixture.panelOf("crates.enabled").inert, true);
  assert.equal(fixture.panelOf("crates.resetOnDeath"), fixture.panelOf("crates.luck"));

  tabs[6].dispatchEvent(new Event("click"));
  assert.deepEqual(selected(), ["Bots"]);
  assert.equal(fixture.panelOf("bots.count").inert, false);
  assert.equal(fixture.panelOf("match.durationSeconds").inert, true);

  // Arrow keys, Home, and End move between tabs and wrap around.
  const tablist = fixture.descendants(fixture.element("#settings-fields")).find((item) => item.getAttribute("role") === "tablist");
  assert.ok(tablist);
  const press = (key: string) => tablist.dispatchEvent(Object.assign(new Event("keydown", { cancelable: true }), { key }));
  press("ArrowRight");
  assert.deepEqual(selected(), ["Gameplay"]);
  assert.equal(FakeElement.focused, tabs[0]);
  press("ArrowLeft");
  assert.deepEqual(selected(), ["Bots"]);
  press("Home");
  assert.deepEqual(selected(), ["Gameplay"]);
  press("End");
  assert.deepEqual(selected(), ["Bots"]);
  press("ArrowLeft");
  assert.deepEqual(selected(), ["Crates"]);
  assert.equal(fixture.panelOf("crates.enabled").inert, false);

  settings.show(defaults);
  assert.deepEqual(selected(), ["Crates"], "reopens where it was left");
  assert.equal(settings.currentTab, "crates");
});

test("a rejected setting on another tab is brought into view", (t) => {
  const fixture = dialogFixture();
  installDocument(t, fixture.document);
  const settings = new SettingsDialog(fixture.dialog as HTMLDialogElement, fixture.form, defaults, () => {}, () => {});
  settings.show(defaults);
  assert.equal(settings.currentTab, "gameplay");
  fixture.input("bots.count").value = "";
  fixture.formEvents.dispatchEvent(new Event("submit", { cancelable: true }));
  assert.match(fixture.element("#settings-error").textContent, /Bot count is required/);
  assert.equal(settings.currentTab, "bots");
  assert.equal(FakeElement.focused, fixture.input("bots.count"));

  // Range errors from validation name the field too.
  fixture.input("bots.count").value = "3";
  fixture.input("arena.obstacleMinCount").value = "30";
  fixture.input("arena.obstacleMaxCount").value = "5";
  fixture.formEvents.dispatchEvent(new Event("submit", { cancelable: true }));
  assert.match(fixture.element("#settings-error").textContent, /minimums/);
  assert.equal(settings.currentTab, "arena");
  assert.equal(FakeElement.focused, fixture.input("arena.obstacleMinCount"));
});

test("crate settings: two-stop switches, a spawn interval pair, named luck ends, and dimming while off", (t) => {
  const fixture = dialogFixture();
  installDocument(t, fixture.document);
  const applied: GameConfig[] = [];
  const settings = new SettingsDialog(fixture.dialog as HTMLDialogElement, fixture.form,
    defaults, (config) => applied.push(config), () => {});
  assert.equal(defaults.crates.luck, 50, "an even mix by default");
  settings.show(defaults);
  const dependents = ["crates.spawnMinSeconds", "crates.spawnMaxSeconds", "crates.maxCount", "crates.lifetimeSeconds",
    "crates.luck", "crates.effectShots", "crates.effectSeconds", "crates.resetOnDeath"];
  const parts = (name: string) => fixture.descendants(fixture.field(name));
  const shown = (name: string) => parts(name).find((item) => item.className === "settings-choice-value")?.textContent;
  const scaleWords = (name: string) => parts(name).filter((item) => item.className === "settings-scale")
    .flatMap((scale) => scale.children.map((end) => end.textContent));
  const note = (name: string) => parts(name).find((item) => item.className === "settings-note");

  // Both switches are sliders with an Off and an On stop, not checkboxes.
  for (const name of ["crates.enabled", "crates.resetOnDeath"]) {
    const thumb = fixture.slider(name);
    assert.deepEqual([Reflect.get(thumb, "min"), Reflect.get(thumb, "max")], ["0", "1"], name);
    assert.deepEqual(scaleWords(name), ["Off", "On"], name);
    assert.equal(parts(name).some((item) => item.type === "checkbox"), false, name);
  }

  assert.equal(fixture.input("crates.enabled").value, String(defaults.crates.enabled));
  assert.equal(shown("crates.enabled"), defaults.crates.enabled ? "On" : "Off");
  assert.equal(shown("crates.resetOnDeath"), defaults.crates.resetOnDeath ? "On" : "Off");
  // The spawn interval is one field with a two-thumb slider; luck names its ends.
  assert.equal(fixture.field("crates.spawnMinSeconds"), fixture.field("crates.spawnMaxSeconds"));
  assert.equal(fixture.thumbs("crates.spawnMinSeconds").length, 2);
  assert.deepEqual(scaleWords("crates.luck"), ["Cursed", "Blessed"]);
  assert.equal(fixture.slider("crates.luck").value, "50");

  const turn = (on: boolean) => {
    const thumb = fixture.slider("crates.enabled");
    thumb.value = on ? "1" : "0";
    thumb.dispatchEvent(new Event("input"));
  };
  const dimmed = (on: boolean) => {
    for (const name of dependents) {
      assert.equal(fixture.field(name).classList.contains("is-irrelevant"), on, name);
      assert.equal(fixture.input(name).disabled, on, name);
      assert.ok(fixture.thumbs(name).every((thumb) => thumb.disabled === on), `${name} thumbs`);
      assert.equal(note(name)?.hidden, !on, `${name} note`);
      assert.equal(note(name)?.textContent, "Crates are off.");
    }

    assert.equal(fixture.field("crates.enabled").classList.contains("is-irrelevant"), false);
  };

  turn(false);
  assert.equal(shown("crates.enabled"), "Off");
  dimmed(true);
  turn(true);
  assert.equal(fixture.input("crates.enabled").value, "true");
  assert.equal(shown("crates.enabled"), "On");
  dimmed(false);

  fixture.slider("crates.resetOnDeath").value = "0";
  fixture.slider("crates.resetOnDeath").dispatchEvent(new Event("input"));
  assert.equal(shown("crates.resetOnDeath"), "Off");
  fixture.slider("crates.luck").value = "75";
  fixture.slider("crates.luck").dispatchEvent(new Event("input"));
  const [low, high] = fixture.thumbs("crates.spawnMinSeconds");
  low.value = "30";
  low.dispatchEvent(new Event("input"));
  high.value = "5";
  high.dispatchEvent(new Event("input"));
  fixture.input("crates.effectShots").value = "4";
  fixture.input("crates.effectSeconds").value = "3";
  fixture.formEvents.dispatchEvent(new Event("submit", { cancelable: true }));
  assert.deepEqual(applied[0].crates, {
    ...defaults.crates,
    enabled: true,
    resetOnDeath: false,
    luck: 75,
    spawnMinSeconds: 5,
    spawnMaxSeconds: 30,
    effectShots: 4,
    effectSeconds: 3
  });

  // Reopening shows the applied values; restoring defaults puts every crate setting back.
  settings.show(applied[0]);
  assert.equal(shown("crates.enabled"), "On");
  assert.equal(fixture.slider("crates.luck").value, "75");
  fixture.element("#settings-reset").dispatchEvent(new Event("click"));
  assert.equal(fixture.input("crates.enabled").value, String(defaults.crates.enabled));
  assert.equal(fixture.slider("crates.luck").value, "50");
  assert.equal(shown("crates.resetOnDeath"), defaults.crates.resetOnDeath ? "On" : "Off");
});

test("crate settings are validated like the others", () => {
  const values = valuesFor(defaults);
  values["crates.enabled"] = "true";
  values["crates.resetOnDeath"] = "false";
  const updated = configFromValues(defaults, values);
  assert.equal(updated.crates.enabled, true);
  assert.equal(updated.crates.resetOnDeath, false);
  assert.equal(defaults.crates.resetOnDeath, true, "defaults are not changed");

  for (const [name, value, message] of [
    ["crates.enabled", "on", /Crates must be on or off/],
    ["crates.luck", "101", /crates\.luck must be an integer between 0 and 100/],
    ["crates.maxCount", "0", /crates\.maxCount must be an integer between 1 and 10/],
    ["crates.effectShots", "2.5", /crates\.effectShots must be an integer/],
    ["crates.effectSeconds", "0", /crates\.effectSeconds must be a number between 1 and 60/],
    ["crates.lifetimeSeconds", "", /Crate lifetime is required/]
  ] as const) {
    const wrong = { ...valuesFor(defaults), [name]: value };
    assert.throws(() => configFromValues(defaults, wrong), message, name);
  }

  assert.throws(() => validateConfig({ ...structuredClone(defaults), crates: undefined }), /"crates" is missing/);
});

test("the Crates tab opens a list of every kind of crate, each with its icon, name, description, and switch", (t) => {
  const fixture = dialogFixture();
  installDocument(t, fixture.document);
  const applied: GameConfig[] = [];
  const settings = new SettingsDialog(fixture.dialog as HTMLDialogElement, fixture.form,
    defaults, (config) => applied.push(config), () => {});
  settings.show(defaults);
  settings.selectTab("crates");
  const kinds = crateModules();
  const field = fixture.field("crates.disabled");
  const parts = fixture.descendants(field);
  const open = parts.find((item) => item.textContent === "CHOOSE CRATES ›");
  const count = () => parts.find((item) => item.className === "settings-choice-value")?.textContent;
  assert.ok(open);
  assert.equal(count(), `${kinds.length} of ${kinds.length} on`);
  const panel = fixture.panelOf("crates.disabled");
  const view = fixture.descendants(panel).find((item) => item.className === "settings-subview");
  assert.ok(view);
  assert.equal(view.hidden, true);

  open.dispatchEvent(new Event("click"));
  assert.equal(view.hidden, false);
  assert.ok(panel.classList.contains("has-view"), "the view covers the tab's settings");
  const rows = fixture.descendants(view).filter((item) => item.className === "crate-row");
  assert.equal(rows.length, kinds.length);
  const switches = fixture.descendants(view).filter((item) => item.className === "crate-switch");
  assert.equal(FakeElement.focused, switches[0]);

  kinds.forEach((kind, index) => {
    const texts = fixture.descendants(rows[index]).map((item) => [item.className, item.textContent]);
    assert.deepEqual(texts.find(([name]) => name === "crate-icon"), ["crate-icon", kind.symbol]);
    assert.deepEqual(texts.find(([name]) => name === "crate-name"), ["crate-name", kind.name]);
    assert.deepEqual(texts.find(([name]) => name === "crate-description"), ["crate-description", kind.description]);
    assert.equal(switches[index].checked, true, `${kind.id} starts on`);
    assert.equal(switches[index].getAttribute("role"), "switch");
  });

  // Turning two kinds off writes their ids and updates the counts.
  for (const index of [0, 2]) {
    switches[index].checked = false;
    switches[index].dispatchEvent(new Event("change"));
  }

  assert.equal(fixture.input("crates.disabled").value, `${kinds[0].id},${kinds[2].id}`);
  assert.equal(count(), `${kinds.length - 2} of ${kinds.length} on`);
  const back = fixture.descendants(view).find((item) => item.textContent === "‹ BACK");
  back?.dispatchEvent(new Event("click"));
  assert.equal(view.hidden, true);
  assert.equal(panel.classList.contains("has-view"), false);
  assert.equal(FakeElement.focused, open, "the focus returns to the button");

  fixture.formEvents.dispatchEvent(new Event("submit", { cancelable: true }));
  assert.deepEqual(applied[0].crates.disabled, [kinds[0].id, kinds[2].id]);
  assert.deepEqual(defaults.crates.disabled, [], "defaults are not changed");

  // Reopened, the switches show the applied choice; Restore Defaults turns every kind on again.
  settings.show(applied[0]);
  assert.deepEqual(switches.map((item) => item.checked), kinds.map((_, index) => index !== 0 && index !== 2));
  fixture.element("#settings-reset").dispatchEvent(new Event("click"));
  assert.ok(switches.every((item) => item.checked));
  assert.equal(count(), `${kinds.length} of ${kinds.length} on`);

  // Leaving the tab, or reopening the dialog, shows the tab's settings again.
  open.dispatchEvent(new Event("click"));
  settings.selectTab("bots");
  assert.equal(view.hidden, true);
  settings.selectTab("crates");
  open.dispatchEvent(new Event("click"));
  settings.show(defaults);
  assert.equal(view.hidden, true);

  // With crates off, the button is disabled with the other crate settings.
  const enabled = fixture.slider("crates.enabled");
  enabled.value = "0";
  enabled.dispatchEvent(new Event("input"));
  assert.equal(open.disabled, true);
  assert.ok(field.classList.contains("is-irrelevant"));
});

test("the crate list is read from and written to the form as comma-separated ids", () => {
  const values = valuesFor({ ...defaults, crates: { ...defaults.crates, disabled: ["firecracker", "megabeam"] } });
  assert.equal(values["crates.disabled"], "firecracker,megabeam");
  assert.deepEqual(configFromValues(defaults, values).crates.disabled, ["firecracker", "megabeam"]);
  assert.deepEqual(configFromValues(defaults, { ...values, "crates.disabled": "" }).crates.disabled, []);
  assert.throws(() => validateConfig({ ...structuredClone(defaults), crates: { ...defaults.crates, disabled: "firecracker" } }),
    /crates\.disabled must be a list of crate ids/);
  assert.throws(() => validateConfig({ ...structuredClone(defaults), crates: { ...defaults.crates, disabled: [3] } }),
    /crates\.disabled must be a list of crate ids/);
});

test("the crate list puts good crates and bad crates in separate groups, good first, each with its own count", (t) => {
  const fixture = dialogFixture();
  installDocument(t, fixture.document);
  const settings = new SettingsDialog(fixture.dialog as HTMLDialogElement, fixture.form, defaults, () => {}, () => {});
  settings.show(defaults);
  const panel = fixture.panelOf("crates.disabled");
  const groups = fixture.descendants(panel).filter((item) => item.className.startsWith("crate-group is-"));
  assert.deepEqual(groups.map((group) => group.className), ["crate-group is-good", "crate-group is-bad"]);
  const names = (group: (typeof groups)[number]) =>
    fixture.descendants(group).filter((item) => item.className === "crate-name").map((item) => item.textContent);
  const kinds = crateModules();
  assert.deepEqual(names(groups[0]), kinds.filter((kind) => kind.effect === "good").map((kind) => kind.name));
  assert.deepEqual(names(groups[1]), kinds.filter((kind) => kind.effect === "bad").map((kind) => kind.name));
  const count = (group: (typeof groups)[number]) =>
    fixture.descendants(group).find((item) => item.className === "crate-group-count")?.textContent;
  const bad = kinds.filter((kind) => kind.effect === "bad").length;
  assert.equal(count(groups[1]), `${bad} of ${bad} on`);
  const badSwitch = fixture.descendants(groups[1]).find((item) => item.className === "crate-switch");
  assert.ok(badSwitch);
  badSwitch.checked = false;
  badSwitch.dispatchEvent(new Event("change"));
  assert.equal(count(groups[1]), `${bad - 1} of ${bad} on`);
  const good = kinds.length - bad;
  assert.equal(count(groups[0]), `${good} of ${good} on`);
});
