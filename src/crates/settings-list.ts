import { crateModules } from "./modules.ts";
import type { CrateModule } from "./types.ts";

/** Words for how a crate's modifier runs out, under its name in the list (its group says whether it helps). */
export function crateTags(crate: CrateModule): string {
  return crate.lasts === "shots" ? "Lasts shots" : "Lasts a time";
}

/** The ids turned off, as the settings form holds them: comma-separated. */
export function disabledIds(value: string): Set<string> {
  return new Set(value.split(",").map((id) => id.trim()).filter(Boolean));
}

/** "4 of 5 on": how many kinds of crate are on. */
export function crateCount(value: string, crates: readonly CrateModule[] = crateModules()): string {
  const off = disabledIds(value);
  return `${crates.filter((crate) => !off.has(crate.id)).length} of ${crates.length} on`;
}

export interface CrateList {
  element: HTMLElement;
  /** Sets each switch from the form's value. */
  sync(): void;
  /** The first switch, to move the focus to. */
  first: HTMLInputElement | null;
}

/** The groups of the list, in order: good crates first (on the left), then bad ones. */
const GROUPS = [
  { effect: "good", title: "Good crates" },
  { effect: "bad", title: "Bad crates" }
] as const;

/**
 * The list of every kind of crate for the settings, good ones and bad ones in separate groups (side by side where
 * there is room), each kind with its icon, name, kind, an on/off switch, and its description, in rows of one
 * height that line up across the groups. Each group's heading
 * counts the kinds on. The switches edit `input`, which holds the ids turned off; `changed` is called after each
 * change.
 */
export function createCrateList(
  input: HTMLInputElement, changed: () => void, crates: readonly CrateModule[] = crateModules()
): CrateList {
  const element = document.createElement("div");
  element.className = "crate-groups";
  // Row counts for the layout, which gives every crate a row of the same height and lines the groups up.
  const sizes = GROUPS.map(({ effect }) => crates.filter((crate) => crate.effect === effect).length);
  element.style.setProperty("--good-rows", String(Math.max(1, sizes[0])));
  element.style.setProperty("--bad-rows", String(Math.max(1, sizes[1])));
  element.style.setProperty("--crate-rows", String(Math.max(1, ...sizes)));
  const switches = new Map<string, HTMLInputElement>();
  const counts: { output: HTMLElement; members: CrateModule[] }[] = [];
  const showCounts = () => {
    for (const { output, members } of counts) {
      output.textContent = crateCount(input.value, members);
    }
  };

  for (const { effect, title } of GROUPS) {
    const members = crates.filter((crate) => crate.effect === effect);

    if (!members.length) {
      continue;
    }

    const group = document.createElement("section");
    group.className = `crate-group is-${effect}`;
    const heading = document.createElement("h3");
    heading.className = "crate-group-title";
    heading.id = `crate-group-${effect}`;
    heading.textContent = title;
    group.setAttribute("aria-labelledby", heading.id);
    const count = document.createElement("output");
    count.className = "crate-group-count";
    counts.push({ output: count, members });
    const header = document.createElement("div");
    header.className = "crate-group-header";
    header.append(heading, count);
    const list = document.createElement("ul");
    list.className = "crate-list";

    for (const crate of members) {
      const row = document.createElement("li");
      row.className = "crate-row";
      const icon = document.createElement("span");
      icon.className = "crate-icon";
      icon.textContent = crate.symbol;
      icon.setAttribute("aria-hidden", "true");
      const text = document.createElement("div");
      text.className = "crate-text";
      const name = document.createElement("label");
      name.className = "crate-name";
      name.textContent = crate.name;
      const tags = document.createElement("small");
      tags.className = `crate-tags is-${crate.effect}`;
      tags.textContent = crateTags(crate);
      const description = document.createElement("small");
      description.className = "crate-description";
      description.id = `crate-description-${crate.id}`;
      description.textContent = crate.description;
      const toggle = document.createElement("input");
      toggle.type = "checkbox";
      toggle.className = "crate-switch";
      toggle.id = `crate-switch-${crate.id}`;
      toggle.setAttribute("role", "switch");
      toggle.setAttribute("aria-describedby", description.id);
      name.htmlFor = toggle.id;
      toggle.addEventListener("change", () => {
        // Kinds not in the list (no longer in the game) are dropped.
        input.value = crates.filter((item) => !switches.get(item.id)?.checked).map((item) => item.id).join(",");
        showCounts();
        changed();
      });
      switches.set(crate.id, toggle);
      text.append(name, tags, description);
      row.append(icon, text, toggle);
      list.append(row);
    }

    group.append(header, list);
    element.append(group);
  }

  return {
    element,
    first: switches.values().next().value ?? null,
    sync() {
      const off = disabledIds(input.value);

      for (const [id, toggle] of switches) {
        toggle.checked = !off.has(id);
      }

      showCounts();
    }
  };
}
