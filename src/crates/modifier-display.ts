import { modifierLeft } from "./render.ts";
import type { CrateModule, Modifier } from "./types.ts";

/**
 * The player's modifier in the arena's bar: a green box (red for a bad one) with its symbol, name, and what is left of it, hidden
 * while the player has none. A new modifier flashes as it arrives. Screen readers hear its name when it changes
 * (not the countdown), through `status`.
 */
export class ModifierDisplay {
  private readonly box: HTMLElement;
  private readonly symbol: HTMLElement;
  private readonly name: HTMLElement;
  private readonly left: HTMLElement;
  private readonly status: HTMLElement;
  private shown: Modifier | null = null;
  private crate: CrateModule | null = null;
  private leftText = "";

  constructor(box: HTMLElement, status: HTMLElement) {
    const part = (selector: string) => {
      const found = box.querySelector<HTMLElement>(selector);

      if (!found) {
        throw new Error(`The modifier box has no ${selector}.`);
      }

      return found;
    };
    this.box = box;
    this.symbol = part(".modifier-symbol");
    this.name = part(".modifier-name");
    this.left = part(".modifier-left");
    this.status = status;
  }

  /** Shows `modifier` (the player's, or null); cheap to call every frame. */
  update(modifier: Modifier | null): void {
    if (modifier !== this.shown) {
      const crate = modifier?.crate ?? null;
      this.shown = modifier;
      this.box.classList.toggle("hidden", !modifier);

      if (crate && crate !== this.crate) {
        // Good modifiers are green, bad ones red.
        this.box.classList.toggle("is-bad", crate.effect === "bad");
        this.symbol.textContent = crate.symbol;
        this.name.textContent = crate.name;
        this.box.title = crate.description;
      }

      if (modifier) {
        // Restarts the arrival flash, even for another crate of the same kind.
        this.box.classList.remove("is-new");
        void this.box.offsetWidth;
        this.box.classList.add("is-new");
      }

      if (crate !== this.crate) {
        this.status.textContent = crate ? `Modifier: ${crate.name}` : this.crate ? "Modifier ended" : "";
        this.crate = crate;
      }
    }

    const left = modifier ? modifierLeft(modifier) : "";

    if (left !== this.leftText) {
      this.left.textContent = left;
      this.leftText = left;
    }
  }
}
