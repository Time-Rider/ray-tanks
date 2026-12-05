/**
 * Hint bubbles for buttons that show only an icon, or whose name needs a word of explanation. A button's hint is
 * its `data-hint` text, under its `data-hint-title` if it has one; both are read when the hint shows, so they can
 * change with the button (Pause and Resume).
 *
 * A hint shows below its button while the mouse rests on it, while it has the keyboard's focus, or after a long
 * press on a touch screen. A long press only shows the hint: it does not also press the button.
 */

/** How long the mouse rests on a button, or a finger presses it, before its hint shows, in milliseconds. */
const MOUSE_DELAY = 350;
const LONG_PRESS = 450;

export class Hints {
  private readonly container: HTMLElement;
  private readonly bubble: HTMLDivElement;
  private shownFor: HTMLElement | null = null;
  private timer = 0;

  /** Hints show inside `container` (positioned), so they stay in view with it, such as in full screen. */
  constructor(container: HTMLElement) {
    this.container = container;
    this.bubble = document.createElement("div");
    this.bubble.className = "hint";
    this.bubble.setAttribute("role", "tooltip");
    this.bubble.hidden = true;
    container.append(this.bubble);
    // Any other press puts a hint shown by a long press away.
    document.addEventListener("pointerdown", (event) => {
      if (this.shownFor && !this.shownFor.contains(event.target as Node)) {
        this.hide();
      }
    }, { capture: true });
  }

  attach(button: HTMLElement): void {
    let longPressed = false;

    button.addEventListener("pointerenter", (event) => {
      if (event.pointerType === "mouse") {
        this.later(button, MOUSE_DELAY);
      }
    });
    button.addEventListener("pointerleave", (event) => {
      if (event.pointerType === "mouse") {
        this.hide(button);
      }
    });
    button.addEventListener("focus", () => {
      if (button.matches(":focus-visible")) {
        this.show(button);
      }
    });
    button.addEventListener("blur", () => this.hide(button));
    button.addEventListener("pointerdown", (event) => {
      if (event.pointerType === "touch") {
        longPressed = false;
        window.clearTimeout(this.timer);
        this.timer = window.setTimeout(() => {
          longPressed = true;
          this.show(button);
        }, LONG_PRESS);
      } else {
        this.hide(button);
      }
    });

    for (const type of ["pointerup", "pointercancel"] as const) {
      button.addEventListener(type, () => window.clearTimeout(this.timer));
    }

    // The click after a long press would press the button, so it is dropped.
    button.addEventListener("click", (event) => {
      if (longPressed) {
        longPressed = false;
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    }, { capture: true });
    button.addEventListener("contextmenu", (event) => event.preventDefault());
  }

  /** Updates a hint that is showing, after its button changed (such as Pause to Resume). */
  refresh(button: HTMLElement): void {
    if (this.shownFor === button) {
      this.show(button);
    }
  }

  hide(button?: HTMLElement): void {
    window.clearTimeout(this.timer);

    if (!button || this.shownFor === button) {
      this.bubble.hidden = true;
      this.shownFor = null;
    }
  }

  private later(button: HTMLElement, delay: number): void {
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.show(button), delay);
  }

  private show(button: HTMLElement): void {
    const text = button.dataset.hint;

    if (!text) {
      return;
    }

    const title = button.dataset.hintTitle;
    const heading = document.createElement("strong");
    heading.textContent = title ?? "";
    this.bubble.replaceChildren(...title ? [heading] : [], text);
    this.bubble.hidden = false;
    this.shownFor = button;

    // Below the button, kept within the container; the arrow points at the button's middle.
    const area = this.container.getBoundingClientRect();
    const target = button.getBoundingClientRect();
    const width = this.bubble.offsetWidth;
    const middle = target.left + target.width / 2 - area.left;
    const left = Math.min(Math.max(4, middle - width / 2), Math.max(4, area.width - width - 4));
    this.bubble.style.left = `${left}px`;
    this.bubble.style.top = `${target.bottom - area.top + 8}px`;
    this.bubble.style.setProperty("--arrow", `${middle - left}px`);
  }
}
