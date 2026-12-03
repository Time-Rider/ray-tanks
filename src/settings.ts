import { configFields, validateConfig, type GameConfig } from "./config.ts";

export function configFromValues(base: GameConfig, values: Readonly<Record<string, string>>): GameConfig {
  const updated: GameConfig = {
    match: { ...base.match },
    arena: { ...base.arena },
    tank: { ...base.tank },
    laser: { ...base.laser },
    bots: { ...base.bots }
  };

  for (const field of configFields) {
    const name = `${field.group}.${field.key}`;
    const raw = values[name];

    if (typeof raw !== "string" || raw.trim() === "") {
      throw new Error(`${field.label} is required.`);
    }

    const value = Number(raw);

    if (!Number.isFinite(value)) {
      throw new Error(`${field.label} must be a number.`);
    }

    const section: Record<string, number> = updated[field.group];
    section[field.key] = value;
  }

  return validateConfig(updated);
}

export class SettingsDialog {
  private readonly inputs = new Map<string, HTMLInputElement>();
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

    for (const group of [
      "match",
      "arena",
      "tank",
      "laser",
      "bots"
    ] as const) {
      const fieldset = document.createElement("fieldset");
      const legend = document.createElement("legend");
      legend.textContent = group === "bots" ? "BOTS" : group.toUpperCase();
      fieldset.append(legend);
      const grid = document.createElement("div");
      grid.className = "settings-grid";

      for (const field of configFields.filter((item) => item.group === group)) {
        const name = `${field.group}.${field.key}`;
        const label = document.createElement("label");
        label.className = "settings-field";
        const title = document.createElement("span");
        title.textContent = field.label;
        const input = document.createElement("input");
        input.type = "number";
        input.name = name;
        input.min = String(field.min);
        input.max = String(field.max);
        input.step = field.integer ? "1" : "any";
        input.required = true;
        const description = document.createElement("small");
        description.className = "settings-hint";
        description.id = `hint-${field.group}-${field.key}`;
        description.textContent = field.description;
        input.setAttribute("aria-describedby", description.id);
        const hint = document.createElement("small");
        hint.textContent = `${field.min}–${field.max}${field.unit ? ` ${field.unit}` : ""}`;
        label.append(title, input, hint, description);
        grid.append(label);
        this.inputs.set(name, input);
      }

      fieldset.append(grid);
      fields.append(fieldset);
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
          values[name] = input.value;
        }

        const config = configFromValues(this.defaults, values);
        this.apply(config);
        closeDialog();
      } catch (problem) {
        this.error.textContent = problem instanceof Error ? problem.message : String(problem);
        this.error.classList.remove("hidden");
      }
    });
  }

  show(current: GameConfig): void {
    this.populate(current);
    this.clearError();
    this.dialog.showModal();
  }

  private populate(config: GameConfig): void {
    for (const field of configFields) {
      const name = `${field.group}.${field.key}`;
      const section: Record<string, number> = config[field.group];
      const input = this.inputs.get(name);

      if (!input) {
        throw new Error(`Missing settings field ${name}.`);
      }

      input.value = String(section[field.key]);
    }
  }

  private clearError(): void {
    this.error.textContent = "";
    this.error.classList.add("hidden");
  }
}
