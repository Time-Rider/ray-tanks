/**
 * Shows an element full screen: with the browser's full screen where it allows it, and otherwise (as on iPhones,
 * whose browsers only show videos full screen) by making the element fill the window.
 *
 * While it is full screen, either way, the element has the class `is-fullscreen`; while it fills the window
 * instead, the page's root element has the class `fills-window`, so the page behind it can be kept still.
 */
export class FullScreen {
  private readonly element: HTMLElement;
  private readonly document: Document;
  private readonly onChange: () => void;
  private filling = false;

  /** `onChange` is called whenever the element enters or leaves full screen, including when the browser ends it. */
  constructor(element: HTMLElement, onChange: () => void, doc: Document = document) {
    this.element = element;
    this.document = doc;
    this.onChange = onChange;
    // The browser ends its full screen itself on Esc or a system gesture.
    doc.addEventListener("fullscreenchange", () => this.update());
  }

  /** Whether the element is shown full screen, either way. */
  get active(): boolean {
    return this.native || this.filling;
  }

  /** Whether the element fills the window because the browser's full screen is unavailable. */
  get fillsWindow(): boolean {
    return this.filling;
  }

  private get native(): boolean {
    return this.document.fullscreenElement === this.element;
  }

  async enter(): Promise<void> {
    if (this.active) {
      return;
    }

    if (this.document.fullscreenEnabled && typeof this.element.requestFullscreen === "function") {
      try {
        await this.element.requestFullscreen({ navigationUI: "hide" });
        this.update();
        return;
      } catch {
        // Refused, such as inside a frame that does not allow it: fill the window instead.
      }
    }

    this.filling = true;
    this.update();
  }

  async exit(): Promise<void> {
    if (this.filling) {
      this.filling = false;
      this.update();
    } else if (this.native) {
      await this.document.exitFullscreen();
      this.update();
    }
  }

  toggle(): Promise<void> {
    return this.active ? this.exit() : this.enter();
  }

  private update(): void {
    const active = this.active;

    if (active === this.element.classList.contains("is-fullscreen") &&
      this.filling === this.document.documentElement.classList.contains("fills-window")) {
      return;
    }

    this.element.classList.toggle("is-fullscreen", active);
    this.document.documentElement.classList.toggle("fills-window", this.filling);
    this.onChange();
  }
}
