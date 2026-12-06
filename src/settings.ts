import {
  ConfigFieldError, configFields, configRanges, isNumberField, validateConfig, type ChoiceOption, type ConfigField,
  type GameConfig, type NumberField
} from "./config.ts";
import { crateCount, createCrateList } from "./crates/settings-list.ts";

export function configFromValues(base: GameConfig, values: Readonly<Record<string, string>>): GameConfig {
  const updated: GameConfig = {
    match: { ...base.match },
    arena: { ...base.arena },
    tank: { ...base.tank },
    laser: { ...base.laser },
    bots: { ...base.bots },
    fog: { ...base.fog },
    periscope: { ...base.periscope },
    crates: { ...base.crates },
    controls: { ...base.controls }
  };

  for (const field of configFields) {
    const name = `${field.group}.${field.key}`;
    const raw = values[name];

    const section: Record<string, unknown> = updated[field.group];

    if (field.kind === "crateList" && typeof raw === "string") {
      // Comma-separated ids; none is an empty list.
      section[field.key] = raw.split(",").map((id) => id.trim()).filter(Boolean);
      continue;
    }

    if (typeof raw !== "string" || raw.trim() === "") {
      throw new ConfigFieldError(name, `${field.label} is required.`);
    }

    if (field.kind === "choice") {
      section[field.key] = raw;
    } else if (field.kind === "toggle") {
      if (raw !== "true" && raw !== "false") {
        throw new ConfigFieldError(name, `${field.label} must be on or off.`);
      }

      section[field.key] = raw === "true";
    } else {
      const value = Number(raw);

      if (!Number.isFinite(value)) {
        throw new ConfigFieldError(name, `${field.label} must be a number.`);
      }

      section[field.key] = value;
    }
  }

  return validateConfig(updated);
}

function fieldFor(group: string, key: string): NumberField {
  const field = configFields.find((item) => item.group === group && item.key === key);

  if (!field || !isNumberField(field)) {
    throw new Error(`Unknown numeric setting ${group}.${key}.`);
  }

  return field;
}

/** A settings control's value as text, the way `configFromValues` reads it. */
function readControl(control: HTMLInputElement | HTMLSelectElement): string {
  return control.type === "checkbox" ? String((control as HTMLInputElement).checked) : control.value;
}

function writeControl(control: HTMLInputElement | HTMLSelectElement, value: unknown): void {
  if (control.type === "checkbox") {
    (control as HTMLInputElement).checked = value === true;
  } else {
    control.value = String(value);
  }
}

/** A switch shown as a two-stop slider: its off and on values, as the form reads them, with their names. */
function switchChoices([off, on]: readonly [string, string]): ChoiceOption[] {
  return [{ value: "false", label: off }, { value: "true", label: on }];
}

interface SliderControl {
  element: HTMLElement;
  thumbs: HTMLInputElement[];
  /** Moves the thumbs to the values typed in the number boxes. */
  update(): void;
}

function isNumber(value: string): boolean {
  return value.trim() !== "" && Number.isFinite(Number(value));
}

/**
 * A slider with one thumb per number box: one for a single setting, two for a
 * minimum/maximum pair. The number boxes hold the submitted values; the slider is a
 * pointer shortcut that writes to them. Two thumbs are interchangeable, so dragging
 * one past the other swaps which is the minimum instead of getting stuck.
 */
function createSliderControl(field: NumberField, boxes: HTMLInputElement[]): SliderControl {
  const element = document.createElement("div");
  element.className = boxes.length > 1 ? "settings-slider settings-slider-dual" : "settings-slider";
  const track = document.createElement("div");
  track.className = "settings-slider-track";
  const fill = document.createElement("div");
  fill.className = "settings-slider-fill";
  track.append(fill);
  element.append(track);
  const thumbs = boxes.map(() => {
    const thumb = document.createElement("input");
    thumb.type = "range";
    thumb.min = String(field.min);
    thumb.max = String(field.max);
    thumb.step = String(field.step ?? 1);
    thumb.tabIndex = -1;
    thumb.setAttribute("aria-hidden", "true");
    element.append(thumb);
    return thumb;
  });
  const ordered = () => [...thumbs].sort((a, b) => Number(a.value) - Number(b.value));
  const percent = (value: string) =>
    `${(Number(value) - field.min) / (field.max - field.min) * 100}%`;

  function paint(): void {
    const sorted = ordered();
    fill.style.setProperty("--from", sorted.length > 1 ? percent(sorted[0].value) : "0%");
    fill.style.setProperty("--to", percent(sorted[sorted.length - 1].value));
  }

  function write(): void {
    ordered().forEach((thumb, index) => {
      boxes[index].value = thumb.value;
    });
    paint();
  }

  for (const thumb of thumbs) {
    thumb.addEventListener("input", write);
  }

  if (thumbs.length > 1) {
    // Only the thumbs take pointer input, so a press elsewhere on the slider drags
    // whichever thumb is nearest.
    let dragging: HTMLInputElement | null = null;
    const moveTo = (thumb: HTMLInputElement, clientX: number) => {
      const bounds = track.getBoundingClientRect();
      const share = Math.min(1, Math.max(0, (clientX - bounds.left) / bounds.width));
      thumb.value = String(field.min + share * (field.max - field.min));
      write();
    };
    element.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || thumbs.includes(event.target as HTMLInputElement)) {
        return;
      }

      const bounds = track.getBoundingClientRect();
      const value = field.min + (event.clientX - bounds.left) / bounds.width * (field.max - field.min);
      dragging = thumbs.reduce((nearest, thumb) =>
        Math.abs(Number(thumb.value) - value) < Math.abs(Number(nearest.value) - value) ? thumb : nearest);
      element.setPointerCapture(event.pointerId);
      moveTo(dragging, event.clientX);
      event.preventDefault();
    });
    element.addEventListener("pointermove", (event) => {
      if (dragging) {
        moveTo(dragging, event.clientX);
      }
    });
    const stop = () => {
      dragging = null;
    };
    element.addEventListener("pointerup", stop);
    element.addEventListener("pointercancel", stop);
  }

  return {
    element,
    thumbs,
    update() {
      // Blank or non-numeric text leaves its thumb in place; the browser clamps other
      // values to the slider's range and rounds them to the nearest step.
      ordered().forEach((thumb, index) => {
        if (isNumber(boxes[index].value)) {
          thumb.value = boxes[index].value;
        }
      });
      paint();
    }
  };
}

export type SettingsTab = "gameplay" | "modes" | "arena" | "tank" | "laser" | "crates" | "bots";

export const SETTINGS_TABS: readonly {
  id: SettingsTab;
  label: string;
  groups: readonly (keyof GameConfig)[];
}[] = [
  { id: "gameplay", label: "Gameplay", groups: ["match", "controls"] },
  { id: "modes", label: "Modes", groups: ["fog", "periscope"] },
  { id: "arena", label: "Arena", groups: ["arena"] },
  { id: "tank", label: "Tank", groups: ["tank"] },
  { id: "laser", label: "Laser", groups: ["laser"] },
  { id: "crates", label: "Crates", groups: ["crates"] },
  { id: "bots", label: "Bots", groups: ["bots"] }
];

export class SettingsDialog {
  private readonly inputs = new Map<string, HTMLInputElement | HTMLSelectElement>();
  private readonly sliders: SliderControl[] = [];
  /**
   * Each setting's other controls, by setting name: slider thumbs (both settings of a pair share theirs) and
   * buttons. They are disabled with the setting.
   */
  private readonly thumbs = new Map<string, (HTMLInputElement | HTMLButtonElement)[]>();
  /** Closes views opened from a tab (such as the crate list), so the tab shows its settings again. */
  private readonly closeViews: (() => void)[] = [];
  /** Fields that only matter for some values of another field, refreshed when it changes. */
  private readonly dependents: (() => void)[] = [];
  private readonly tabs = new Map<SettingsTab, { tab: HTMLButtonElement; panel: HTMLElement }>();
  /** The open tab; kept while the page is open, so the dialog reopens where it was left. */
  private activeTab: SettingsTab = "gameplay";
  private readonly error: HTMLElement;
  private readonly dialog: HTMLDialogElement;
  private readonly defaults: GameConfig;
  private readonly apply: (config: GameConfig) => void;

  constructor(
    dialog: HTMLDialogElement,
    form: HTMLFormElement,
    defaults: GameConfig,
    apply: (config: GameConfig) => void,
    onClose: () => void
  ) {
    this.dialog = dialog;
    this.defaults = defaults;
    this.apply = apply;
    const fields = form.querySelector<HTMLElement>("#settings-fields");
    const error = form.querySelector<HTMLElement>("#settings-error");
    const reset = form.querySelector<HTMLButtonElement>("#settings-reset");
    const cancel = form.querySelector<HTMLButtonElement>("#settings-cancel");
    const close = form.querySelector<HTMLButtonElement>("#settings-close");

    if (!fields || !error || !reset || !cancel || !close) {
      throw new Error("Settings dialog is incomplete.");
    }

    this.error = error;

    // One tab per settings group (the WAI-ARIA tabs pattern: arrow keys move between tabs).
    const tablist = document.createElement("div");
    tablist.className = "settings-tabs";
    tablist.setAttribute("role", "tablist");
    tablist.setAttribute("aria-label", "Settings categories");
    const panels = document.createElement("div");
    panels.className = "settings-panels";

    for (const { id, label, groups } of SETTINGS_TABS) {
      const tab = document.createElement("button");
      tab.type = "button";
      tab.className = "settings-tab";
      tab.id = `settings-tab-${id}`;
      tab.textContent = label;
      tab.setAttribute("role", "tab");
      tab.setAttribute("aria-controls", `settings-panel-${id}`);
      tab.addEventListener("click", () => this.selectTab(id));
      const panel = document.createElement("div");
      panel.className = "settings-panel";
      panel.id = `settings-panel-${id}`;
      panel.setAttribute("role", "tabpanel");
      panel.setAttribute("aria-labelledby", tab.id);
      const grid = document.createElement("div");
      grid.className = "settings-grid";

      for (const field of configFields.filter((item) => groups.includes(item.group))) {
        const range = configRanges.find((item) => item.group === field.group &&
          (item.minKey === field.key || item.maxKey === field.key));

        if (range?.maxKey === field.key) {
          continue; // Shown with its minimum.
        }

        const members = range ? [fieldFor(field.group, range.minKey), fieldFor(field.group, range.maxKey)] : [field];
        const container = field.kind === "choice" ? this.choiceField(field, field.options())
          : field.kind === "toggle" ? field.stops ? this.choiceField(field, switchChoices(field.stops)) : this.toggleField(field)
            : field.kind === "crateList" ? this.crateListField(field, panel)
              : this.numberField(field, members as NumberField[], range ? { label: range.label, description: range.description } : null);
        grid.append(container);
        this.watchRelevance(field, container, members.map((member) => `${member.group}.${member.key}`));
      }

      panel.append(grid);
      tablist.append(tab);
      panels.append(panel);
      this.tabs.set(id, { tab, panel });
    }

    tablist.addEventListener("keydown", (event) => {
      const order = SETTINGS_TABS.map((item) => item.id);
      const current = order.indexOf(this.activeTab);
      const next = event.key === "ArrowRight" ? order[(current + 1) % order.length]
        : event.key === "ArrowLeft" ? order[(current + order.length - 1) % order.length]
          : event.key === "Home" ? order[0]
            : event.key === "End" ? order[order.length - 1]
              : null;

      if (next) {
        event.preventDefault();
        this.selectTab(next);
        this.tabs.get(next)?.tab.focus();
      }
    });
    fields.append(tablist, panels);
    this.selectTab(this.activeTab);

    for (const [, control] of this.inputs) {
      control.addEventListener("change", () => this.refreshRelevance());
    }

    reset.addEventListener("click", () => {
      this.populate(this.defaults);
      this.clearError();
    });

    let handledCloseEvents = 0;
    const closeDialog = () => {
      if (!dialog.open) {
        return;
      }
      dialog.close();
      handledCloseEvents++;
      onClose();
    };

    cancel.addEventListener("click", closeDialog);
    close.addEventListener("click", closeDialog);
    dialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      closeDialog();
    });
    dialog.addEventListener("close", () => {
      if (handledCloseEvents > 0) {
        handledCloseEvents--;
      } else {
        onClose();
      }
    });

    form.addEventListener("submit", (event) => {
      event.preventDefault();

      try {
        const values: Record<string, string> = {};

        for (const [name, input] of this.inputs) {
          values[name] = readControl(input);
        }

        const config = configFromValues(this.defaults, values);
        this.apply(config);
        closeDialog();
      } catch (problem) {
        this.error.textContent = problem instanceof Error ? problem.message : String(problem);
        this.error.classList.remove("hidden");

        // Show the setting at fault, which may be on another tab.
        if (problem instanceof ConfigFieldError) {
          const control = this.inputs.get(problem.field);
          const fieldGroup = problem.field.split(".")[0] as keyof GameConfig;
          const tab = SETTINGS_TABS.find((item) => item.groups.includes(fieldGroup));

          if (control && tab) {
            this.selectTab(tab.id);
            control.focus();
          }
        }
      }
    });
  }

  show(current: GameConfig): void {
    this.closeOpenViews();
    this.populate(current);
    this.clearError();
    this.dialog.showModal();
  }

  private populate(config: GameConfig): void {
    for (const field of configFields) {
      const name = `${field.group}.${field.key}`;
      const section: Record<string, unknown> = config[field.group];
      const input = this.inputs.get(name);

      if (!input) {
        throw new Error(`Missing settings field ${name}.`);
      }

      writeControl(input, section[field.key]);
    }

    for (const slider of this.sliders) {
      slider.update();
    }

    this.refreshRelevance();
  }

  private field(field: ConfigField, description: string): { container: HTMLDivElement; hint: HTMLElement } {
    const container = document.createElement("div");
    container.className = "settings-field";
    const hint = document.createElement("small");
    hint.className = "settings-hint";
    hint.id = `hint-${field.group}-${field.key}`;
    hint.textContent = description;
    return { container, hint };
  }

  /**
   * A number setting, or a minimum/maximum pair (`pair` gives the pair's title and description):
   * number boxes beside the title and a one- or two-thumb slider below.
   */
  private numberField(field: NumberField, members: NumberField[], pair: { label: string; description: string } | null): HTMLDivElement {
    const { container, hint: description } = this.field(field, pair ? pair.description : field.description);
    const header = document.createElement("div");
    header.className = "settings-field-header";
    const title = document.createElement(pair ? "span" : "label");
    title.className = "settings-field-title";
    title.textContent = pair ? pair.label : field.label;
    const values = document.createElement("div");
    values.className = "settings-values";
    const boxes = members.map((member) => {
      const input = document.createElement("input");
      input.type = "number";
      input.id = `setting-${member.group}-${member.key}`;
      input.name = `${member.group}.${member.key}`;
      input.min = String(member.min);
      input.max = String(member.max);
      input.step = member.integer ? "1" : "any";
      input.required = true;
      input.setAttribute("aria-describedby", description.id);
      this.inputs.set(input.name, input);
      return input;
    });

    if (pair) {
      // The visible title names the pair; each box is named for its own setting.
      title.id = `title-${field.group}-${field.key}`;
      container.setAttribute("role", "group");
      container.setAttribute("aria-labelledby", title.id);
      boxes.forEach((box, index) => box.setAttribute("aria-label", members[index].label));
      const dash = document.createElement("span");
      dash.className = "settings-values-dash";
      dash.textContent = "–";
      dash.setAttribute("aria-hidden", "true");
      values.append(boxes[0], dash, boxes[1]);
    } else {
      (title as HTMLLabelElement).htmlFor = boxes[0].id;
      values.append(boxes[0]);
    }

    const slider = createSliderControl(field, boxes);

    for (const box of boxes) {
      this.thumbs.set(box.name, slider.thumbs);
      box.addEventListener("input", slider.update);
    }

    const scale = document.createElement("small");
    scale.className = "settings-scale";

    if (field.scale) {
      const [low, high] = field.scale.map((word) => {
        const end = document.createElement("span");
        end.textContent = word;
        return end;
      });
      scale.append(low, high);
    } else {
      scale.textContent = `${field.min}–${field.max}${field.unit ? ` ${field.unit}` : ""}`;
    }

    header.append(title, values);
    container.append(header, slider.element, scale, description);
    this.sliders.push(slider);
    return container;
  }

  /**
   * A choice among a few values (or a switch's off and on): a slider with a stop for each, and the chosen value's
   * name in the box beside the title. A hidden select holds the value for the form, as the other fields' inputs do.
   */
  private choiceField(field: ConfigField, choices: readonly ChoiceOption[]): HTMLDivElement {
    const { container, hint } = this.field(field, field.description);
    const select = document.createElement("select");
    select.name = `${field.group}.${field.key}`;
    select.hidden = true;

    for (const choice of choices) {
      const option = document.createElement("option");
      option.value = choice.value;
      option.textContent = choice.label;
      select.append(option);
    }

    const header = document.createElement("div");
    header.className = "settings-field-header";
    const title = document.createElement("label");
    title.className = "settings-field-title";
    title.textContent = field.label;
    const values = document.createElement("div");
    values.className = "settings-values";
    const shown = document.createElement("output");
    shown.className = "settings-choice-value";
    shown.setAttribute("aria-hidden", "true");
    values.append(shown);
    const slider = document.createElement("div");
    slider.className = "settings-slider settings-slider-choice";
    const track = document.createElement("div");
    track.className = "settings-slider-track";
    const thumb = document.createElement("input");
    thumb.type = "range";
    thumb.id = `setting-${field.group}-${field.key}`;
    thumb.min = "0";
    thumb.max = String(choices.length - 1);
    thumb.step = "1";
    thumb.setAttribute("aria-describedby", hint.id);
    title.htmlFor = thumb.id;
    slider.append(track, thumb);
    const scale = document.createElement("small");
    scale.className = "settings-scale";
    scale.append(...choices.map((choice) => {
      const stop = document.createElement("span");
      stop.textContent = choice.label;
      return stop;
    }));

    // Shows the select's value on the slider and in the box.
    const update = () => {
      const index = Math.max(0, choices.findIndex((choice) => choice.value === select.value));
      thumb.value = String(index);
      thumb.setAttribute("aria-valuetext", choices[index].label);
      shown.textContent = choices[index].label;
    };
    thumb.addEventListener("input", () => {
      select.value = choices[Number(thumb.value)].value;
      update();
      select.dispatchEvent(new Event("change"));
    });

    header.append(title, values);
    container.append(header, slider, scale, hint, select);
    this.inputs.set(select.name, select);
    this.thumbs.set(select.name, [thumb]);
    this.sliders.push({ element: slider, thumbs: [thumb], update });
    return container;
  }

  /**
   * The kinds of crate that can appear: a count and a button that opens a view of every kind, each with its
   * switch, in place of the tab's settings. A hidden input holds the ids turned off, comma-separated.
   */
  private crateListField(field: ConfigField, panel: HTMLElement): HTMLDivElement {
    const { container, hint } = this.field(field, field.description);
    const name = `${field.group}.${field.key}`;
    const input = document.createElement("input");
    input.type = "hidden";
    input.name = name;
    input.id = `setting-${field.group}-${field.key}`;
    const header = document.createElement("div");
    header.className = "settings-field-header";
    const title = document.createElement("span");
    title.className = "settings-field-title";
    title.textContent = field.label;
    const count = document.createElement("output");
    count.className = "settings-choice-value";
    const open = document.createElement("button");
    open.type = "button";
    open.className = "button button-quiet settings-open-view";
    open.textContent = "CHOOSE CRATES ›";
    open.setAttribute("aria-describedby", hint.id);

    // The view: a Back button and the list, over the tab's settings.
    const view = document.createElement("div");
    view.className = "settings-subview";
    view.id = `settings-view-${field.group}-${field.key}`;
    view.hidden = true;
    view.setAttribute("role", "group");
    view.setAttribute("aria-label", field.label);
    const bar = document.createElement("div");
    bar.className = "settings-subview-bar";
    const back = document.createElement("button");
    back.type = "button";
    back.className = "button button-quiet";
    back.textContent = "‹ BACK";
    const heading = document.createElement("strong");
    heading.className = "settings-subview-title";
    heading.textContent = field.label;
    const viewCount = document.createElement("output");
    viewCount.className = "settings-choice-value";
    const showCount = () => {
      count.textContent = crateCount(input.value);
      viewCount.textContent = count.textContent;
    };
    const list = createCrateList(input, showCount);
    bar.append(back, heading, viewCount);
    view.append(bar, list.element);
    panel.append(view);
    open.setAttribute("aria-controls", view.id);

    const close = (refocus: boolean) => {
      if (view.hidden) {
        return;
      }

      view.hidden = true;
      panel.classList.remove("has-view");

      if (refocus) {
        open.focus();
      }
    };
    open.addEventListener("click", () => {
      view.hidden = false;
      panel.classList.add("has-view");
      (list.first ?? back).focus();
    });
    back.addEventListener("click", () => close(true));
    this.closeViews.push(() => close(false));

    header.append(title, count);
    container.append(header, open, hint, input);
    this.inputs.set(name, input);
    this.thumbs.set(name, [open]);
    this.sliders.push({ element: container, thumbs: [], update: () => {
      list.sync();
      showCount();
    } });
    return container;
  }

  private closeOpenViews(): void {
    for (const close of this.closeViews) {
      close();
    }
  }

  /** An on/off setting, shown as a checkbox. */
  private toggleField(field: Extract<ConfigField, { kind: "toggle" }>): HTMLDivElement {
    const { container, hint } = this.field(field, field.description);
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.id = `setting-${field.group}-${field.key}`;
    checkbox.name = `${field.group}.${field.key}`;
    checkbox.setAttribute("aria-describedby", hint.id);
    const title = document.createElement("label");
    title.className = "settings-toggle";
    title.htmlFor = checkbox.id;
    title.append(checkbox, document.createTextNode(field.label));
    container.append(title, hint);
    this.inputs.set(checkbox.name, checkbox);
    return container;
  }

  /**
   * Dims and disables a field (every setting it edits, `names`) while the field it depends on has a value it does
   * not use.
   */
  private watchRelevance(field: ConfigField, container: HTMLElement, names: readonly string[]): void {
    const rule = field.relevantWhen;

    if (!rule) {
      return;
    }

    const note = document.createElement("small");
    note.className = "settings-note";
    note.textContent = rule.note;
    container.append(note);
    const controls = [...new Set(names.flatMap((name) => {
      const input = this.inputs.get(name);
      return [...(input ? [input] : []), ...this.thumbs.get(name) ?? []];
    }))];
    this.dependents.push(() => {
      const source = this.inputs.get(rule.field);
      const relevant = !source || rule.values().includes(readControl(source));
      container.classList.toggle("is-irrelevant", !relevant);
      note.hidden = relevant;

      for (const control of controls) {
        control.disabled = !relevant;
      }
    });
  }

  private refreshRelevance(): void {
    for (const refresh of this.dependents) {
      refresh();
    }
  }

  /** The tab currently shown. */
  get currentTab(): SettingsTab {
    return this.activeTab;
  }

  selectTab(group: SettingsTab): void {
    if (group !== this.activeTab) {
      this.closeOpenViews();
    }

    this.activeTab = group;

    for (const [name, { tab, panel }] of this.tabs) {
      const active = name === group;
      tab.setAttribute("aria-selected", String(active));
      tab.tabIndex = active ? 0 : -1;
      tab.classList.toggle("is-active", active);
      panel.classList.toggle("is-active", active);
      // Inactive panels keep their space (so the dialog does not resize between tabs); inert
      // hides them from the keyboard and assistive technology, and CSS makes them invisible.
      panel.inert = !active;
    }
  }

  private clearError(): void {
    this.error.textContent = "";
    this.error.classList.add("hidden");
  }
}
