/**
 * A styled dropdown over a native select, which stays the value: choosing an item sets the select's value and fires
 * its "change" event, as choosing it in the select would. The select's options (grouped by its optgroups) make the
 * list, and the dropdown follows changes to its options and disabled state; after setting its value in code, call
 * `refresh`. The select itself is hidden; its label names the dropdown.
 *
 * Keyboard: Enter, Space, or the arrow keys open the list; the arrow keys, Home, and End move through it, typing a
 * letter jumps to an item starting with it, Enter or Space chooses, and Esc or Tab closes it.
 */
export interface DropdownOptions {
  /** An icon before the chosen item's name, as SVG markup. */
  icon?: string;
  /** A short line under an item's name, if it has one. */
  describe?(option: HTMLOptionElement): string | undefined;
  /** Shown at the foot of the open list, such as a link to the map editor. */
  footer?: HTMLElement;
}

/** The attribute that tells the game's keyboard handler that the element handles its own keys. */
export const OWN_KEYS = "data-own-keys";

let dropdowns = 0;

export class Dropdown {
  readonly select: HTMLSelectElement;
  readonly button: HTMLButtonElement;
  private readonly root: HTMLDivElement;
  private readonly value: HTMLSpanElement;
  private readonly popup: HTMLDivElement;
  private readonly list: HTMLDivElement;
  private readonly describe: DropdownOptions["describe"];
  private items: { option: HTMLOptionElement; element: HTMLElement }[] = [];
  private active = -1;
  private typed = "";
  private typedAt = 0;

  constructor(select: HTMLSelectElement, options: DropdownOptions = {}) {
    const id = `dropdown-${++dropdowns}`;
    this.select = select;
    this.describe = options.describe;
    this.root = document.createElement("div");
    this.root.className = "dropdown";
    this.root.setAttribute(OWN_KEYS, "");
    this.button = document.createElement("button");
    this.button.type = "button";
    this.button.id = `${id}-button`;
    this.button.className = "dropdown-button";
    this.button.setAttribute("aria-haspopup", "listbox");
    this.button.setAttribute("aria-expanded", "false");
    this.value = document.createElement("span");
    this.value.id = `${id}-value`;
    this.value.className = "dropdown-value";
    const chevron = document.createElement("span");
    chevron.className = "dropdown-chevron";
    chevron.setAttribute("aria-hidden", "true");
    chevron.innerHTML = '<svg viewBox="0 0 24 24"><path d="M6 9l6 6 6-6" /></svg>';

    if (options.icon) {
      const icon = document.createElement("span");
      icon.className = "dropdown-icon";
      icon.setAttribute("aria-hidden", "true");
      icon.innerHTML = options.icon;
      this.button.append(icon);
    }

    this.button.append(this.value, chevron);
    this.popup = document.createElement("div");
    this.popup.className = "dropdown-popup";
    this.popup.hidden = true;
    this.list = document.createElement("div");
    this.list.id = `${id}-list`;
    this.list.className = "dropdown-list";
    this.list.setAttribute("role", "listbox");
    this.list.tabIndex = -1;
    this.popup.append(this.list);

    if (options.footer) {
      options.footer.classList.add("dropdown-footer");
      this.popup.append(options.footer);
    }

    this.root.append(this.button, this.popup);
    select.after(this.root);
    select.hidden = true;

    // The select's label names the button (and the list), and clicking it opens nothing but focuses the button.
    const label = select.labels?.[0];

    if (label) {
      label.id ||= `${id}-label`;
      label.htmlFor = this.button.id;
      this.button.setAttribute("aria-labelledby", `${label.id} ${this.value.id}`);
      this.list.setAttribute("aria-labelledby", label.id);
    }

    this.button.addEventListener("click", () => this.toggle());
    this.button.addEventListener("keydown", (event) => {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        this.open();
      }
    });
    this.list.addEventListener("keydown", (event) => this.onKey(event));
    this.list.addEventListener("click", (event) => {
      const item = this.items.findIndex(({ element }) => element.contains(event.target as Node));

      if (item >= 0) {
        this.choose(item);
      }
    });
    this.list.addEventListener("pointermove", (event) => {
      const item = this.items.findIndex(({ element }) => element.contains(event.target as Node));

      if (item >= 0 && !this.items[item].option.disabled) {
        this.setActive(item);
      }
    });
    // Closes when the focus or a press goes elsewhere.
    this.root.addEventListener("focusout", (event) => {
      if (!this.root.contains(event.relatedTarget as Node | null)) {
        this.close(false);
      }
    });
    document.addEventListener("pointerdown", (event) => {
      if (!this.popup.hidden && !this.root.contains(event.target as Node)) {
        this.close(false);
      }
    }, { capture: true });
    new MutationObserver(() => this.refresh()).observe(select, {
      childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["disabled", "label"]
    });
    this.refresh();
  }

  get isOpen(): boolean {
    return !this.popup.hidden;
  }

  /** Shows the select's current value and disabled state, and its options if the list is open. */
  refresh(): void {
    const chosen = this.select.selectedOptions[0];
    this.value.textContent = chosen?.textContent ?? "";
    this.button.disabled = this.select.disabled;

    if (this.select.disabled) {
      this.close(false);
    } else if (this.isOpen) {
      this.render();
    }
  }

  open(): void {
    if (this.select.disabled || this.isOpen) {
      return;
    }

    this.render();
    this.popup.hidden = false;
    this.button.setAttribute("aria-expanded", "true");
    this.list.focus({ preventScroll: true });
    this.setActive(Math.max(0, this.items.findIndex(({ option }) => option.selected && !option.disabled)));
  }

  close(restoreFocus = true): void {
    if (!this.isOpen) {
      return;
    }

    this.popup.hidden = true;
    this.button.setAttribute("aria-expanded", "false");
    this.list.removeAttribute("aria-activedescendant");

    if (restoreFocus) {
      this.button.focus({ preventScroll: true });
    }
  }

  private toggle(): void {
    if (this.isOpen) {
      this.close();
    } else {
      this.open();
    }
  }

  /** Rebuilds the list from the select: its options, under their optgroups' names. */
  private render(): void {
    this.items = [];
    const item = (option: HTMLOptionElement) => {
      const element = document.createElement("div");
      element.id = `${this.list.id}-${this.items.length}`;
      element.className = "dropdown-item";
      element.setAttribute("role", "option");
      element.setAttribute("aria-selected", String(option.selected));

      if (option.disabled) {
        element.setAttribute("aria-disabled", "true");
      }

      const name = document.createElement("span");
      name.className = "dropdown-item-name";
      name.textContent = option.textContent;
      element.append(name);
      const description = this.describe?.(option);

      // The item is named by its option alone; the line under it is read as its description.
      if (description) {
        const line = document.createElement("small");
        line.textContent = description;
        line.setAttribute("aria-hidden", "true");
        element.setAttribute("aria-description", description);
        name.append(line);
      }

      this.items.push({ option, element });
      return element;
    };
    const children = [...this.select.children].map((child) => {
      if (child instanceof HTMLOptGroupElement) {
        const group = document.createElement("div");
        group.setAttribute("role", "group");
        const heading = document.createElement("div");
        heading.className = "dropdown-group";
        heading.id = `${this.list.id}-group-${this.items.length}`;
        heading.textContent = child.label;
        group.setAttribute("aria-labelledby", heading.id);
        group.append(heading, ...[...child.children].filter((option) => option instanceof HTMLOptionElement).map(item));
        return group;
      }

      return item(child as HTMLOptionElement);
    });
    this.list.replaceChildren(...children);
  }

  private setActive(index: number): void {
    this.active = index;
    this.items.forEach(({ element }, at) => element.classList.toggle("is-active", at === index));
    const item = this.items[index];

    if (item) {
      this.list.setAttribute("aria-activedescendant", item.element.id);
      item.element.scrollIntoView({ block: "nearest" });
    }
  }

  /** The next item that can be chosen from `from`, going `step` (1 or -1), or `from` if there is none. */
  private next(from: number, step: number): number {
    for (let index = from + step; index >= 0 && index < this.items.length; index += step) {
      if (!this.items[index].option.disabled) {
        return index;
      }
    }

    return from;
  }

  private choose(index: number): void {
    const option = this.items[index]?.option;

    if (!option || option.disabled) {
      return;
    }

    this.close();

    if (this.select.value !== option.value) {
      this.select.value = option.value;
      this.refresh();
      this.select.dispatchEvent(new Event("change", { bubbles: true }));
    }
  }

  private onKey(event: KeyboardEvent): void {
    const keys: Record<string, () => void> = {
      ArrowDown: () => this.setActive(this.next(this.active, 1)),
      ArrowUp: () => this.setActive(this.next(this.active, -1)),
      Home: () => this.setActive(this.next(-1, 1)),
      End: () => this.setActive(this.next(this.items.length, -1)),
      Enter: () => this.choose(this.active),
      " ": () => this.choose(this.active),
      Escape: () => this.close()
    };
    const action = keys[event.key];

    if (action) {
      event.preventDefault();
      // Esc closes only the list, not what contains it (full screen or a dialog).
      event.stopPropagation();
      action();
    } else if (event.key === "Tab") {
      this.close(false);
    } else if (event.key.length === 1 && /\S/.test(event.key)) {
      // Typing jumps to the next item starting with what was typed in the last moment.
      const now = event.timeStamp;
      this.typed = now - this.typedAt < 700 ? this.typed + event.key.toLowerCase() : event.key.toLowerCase();
      this.typedAt = now;
      const order = this.items.map((_, index) => (this.active + 1 + index) % this.items.length);
      const match = order.find((index) => !this.items[index].option.disabled &&
        (this.items[index].option.textContent ?? "").toLowerCase().startsWith(this.typed));

      if (match !== undefined) {
        this.setActive(match);
      }
    }
  }
}
