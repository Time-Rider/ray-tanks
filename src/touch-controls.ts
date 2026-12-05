import type { Stick } from "./steering.ts";

/**
 * Touch controls: one side of the arena steers with a stick that appears under the thumb, and the other side
 * fires. Only touches count; a mouse or pen works the page as before.
 */

/** How far the stick's knob travels from its center, in CSS pixels. */
export const STICK_RADIUS = 60;
/** Within this share of the radius the stick does nothing, so a resting thumb does not steer. */
export const DEAD_ZONE = 0.15;
/** Within this share of the radius the stick only turns the tank, to aim; beyond it the tank drives as well. */
export const AIM_ZONE = 0.45;

export type SteeringSide = "left" | "right";

/** Where the stick is drawn: its center, and the knob's offset from it, in client (CSS pixel) coordinates. */
export interface StickView {
  x: number;
  y: number;
  dx: number;
  dy: number;
}

/**
 * The touches on the controls and the game input they make. A tap on the firing side fires even if the finger
 * lifts before the next frame reads the input; holding it keeps firing whenever the laser is ready, like a key.
 */
export class TouchInput {
  private readonly radius: number;
  private stick: { id: number; x: number; y: number; dx: number; dy: number } | null = null;
  private readonly firing = new Set<number>();
  private shotPending = false;

  constructor(radius = STICK_RADIUS) {
    this.radius = radius;
  }

  /** A finger lands on the steering side (`steering`) or the firing side. A second steering finger is ignored. */
  press(id: number, x: number, y: number, steering: boolean): "steer" | "fire" | null {
    if (steering) {
      if (this.stick) {
        return null;
      }

      this.stick = { id, x, y, dx: 0, dy: 0 };
      return "steer";
    }

    this.firing.add(id);
    this.shotPending = true;
    return "fire";
  }

  /** A finger moves; the stick's center follows a thumb that goes past the knob's reach. */
  move(id: number, x: number, y: number): void {
    const stick = this.stick;

    if (!stick || stick.id !== id) {
      return;
    }

    let dx = x - stick.x;
    let dy = y - stick.y;
    const distance = Math.hypot(dx, dy);

    if (distance > this.radius) {
      dx *= this.radius / distance;
      dy *= this.radius / distance;
      stick.x = x - dx;
      stick.y = y - dy;
    }

    stick.dx = dx;
    stick.dy = dy;
  }

  release(id: number): void {
    if (this.stick?.id === id) {
      this.stick = null;
    }

    this.firing.delete(id);
  }

  /** Forgets every touch, such as when the game pauses. */
  reset(): void {
    this.stick = null;
    this.firing.clear();
    this.shotPending = false;
  }

  /** Whether this finger is one of the controls'. */
  tracks(id: number): boolean {
    return this.stick?.id === id || this.firing.has(id);
  }

  get touching(): boolean {
    return this.stick !== null || this.firing.size > 0;
  }

  get view(): StickView | null {
    return this.stick && { x: this.stick.x, y: this.stick.y, dx: this.stick.dx, dy: this.stick.dy };
  }

  /** The game input for the next frame. Reading it uses up a tap whose finger has already lifted. */
  read(): { stick: Stick | null; fire: boolean } {
    const fire = this.firing.size > 0 || this.shotPending;
    this.shotPending = false;
    return { stick: this.currentStick(), fire };
  }

  private currentStick(): Stick | null {
    if (!this.stick) {
      return null;
    }

    const push = Math.hypot(this.stick.dx, this.stick.dy) / this.radius;

    if (push < DEAD_ZONE) {
      return null;
    }

    return {
      angle: Math.atan2(this.stick.dy, this.stick.dx),
      drive: Math.min(1, Math.max(0, (push - AIM_ZONE) / (1 - AIM_ZONE)))
    };
  }
}

export interface TouchControlsOptions {
  /** Whether touches control the game now: while it is being played, not paused. */
  enabled: () => boolean;
  steeringSide: () => SteeringSide;
}

/**
 * Connects touches on `zone` (the arena, with the space around it in full screen) to a `TouchInput`, and draws
 * the stick and shots on `layer`, which covers the zone without taking touches.
 */
export class TouchControls {
  readonly input = new TouchInput();
  private readonly zone: HTMLElement;
  private readonly layer: HTMLElement;
  private readonly stick: HTMLElement;
  private readonly knob: HTMLElement;

  constructor(zone: HTMLElement, layer: HTMLElement, options: TouchControlsOptions) {
    this.zone = zone;
    this.layer = layer;
    this.stick = document.createElement("div");
    this.stick.className = "touch-stick hidden";
    this.knob = document.createElement("div");
    this.knob.className = "touch-knob";
    const aim = document.createElement("div");
    aim.className = "touch-aim";
    this.stick.append(aim, this.knob);
    layer.append(this.stick);
    this.stick.style.setProperty("--stick-radius", `${STICK_RADIUS}px`);
    this.stick.style.setProperty("--aim-zone", String(AIM_ZONE));

    zone.addEventListener("pointerdown", (event) => {
      // Buttons over the arena, such as Start, work as usual.
      if (event.pointerType !== "touch" || !options.enabled() ||
        (event.target instanceof Element && event.target.closest("button, a, select, input"))) {
        return;
      }

      event.preventDefault();
      const bounds = zone.getBoundingClientRect();
      const onLeft = event.clientX < bounds.left + bounds.width / 2;
      const action = this.input.press(event.pointerId, event.clientX, event.clientY, onLeft === (options.steeringSide() === "left"));

      if (action === "steer") {
        try {
          // The stick keeps following the thumb even past the zone's edge.
          zone.setPointerCapture(event.pointerId);
        } catch {
          // Not a pointer the browser can capture; moves over the zone still count.
        }
      } else if (action === "fire") {
        this.showShot(event.clientX, event.clientY);
      }

      this.draw();
    });

    zone.addEventListener("pointermove", (event) => {
      if (this.input.tracks(event.pointerId)) {
        this.input.move(event.pointerId, event.clientX, event.clientY);
        this.draw();
      }
    });

    for (const type of ["pointerup", "pointercancel"] as const) {
      zone.addEventListener(type, (event) => {
        if (this.input.tracks(event.pointerId)) {
          this.input.release(event.pointerId);
          this.draw();
        }
      });
    }

    // A long press would otherwise open the browser's menu for the canvas.
    zone.addEventListener("contextmenu", (event) => {
      if (this.input.touching) {
        event.preventDefault();
      }
    });
  }

  /** Forgets every touch and hides the stick, such as when the game pauses. */
  reset(): void {
    this.input.reset();
    this.draw();
  }

  private draw(): void {
    const view = this.input.view;
    this.stick.classList.toggle("hidden", !view);

    if (view) {
      const bounds = this.layer.getBoundingClientRect();
      this.stick.style.translate = `${view.x - bounds.left}px ${view.y - bounds.top}px`;
      this.knob.style.translate = `${view.dx}px ${view.dy}px`;
    }
  }

  /** A short ring where a shot was fired from. */
  private showShot(x: number, y: number): void {
    const bounds = this.layer.getBoundingClientRect();
    const ring = document.createElement("div");
    ring.className = "touch-shot";
    ring.style.translate = `${x - bounds.left}px ${y - bounds.top}px`;
    ring.addEventListener("animationend", () => ring.remove());
    this.layer.append(ring);
    // Without animations (reduced motion) the ring would stay; it goes after a moment regardless.
    setTimeout(() => ring.remove(), 600);
  }
}
