/**
 * Makes the canvas a cached picture is drawn on, or returns null where there is no document to make one in
 * (such as in unit tests); pictures are then drawn directly, as they would be without a cache.
 */
export type CanvasFactory = () => HTMLCanvasElement | null;

export const documentCanvas: CanvasFactory = () => typeof document === "undefined" ? null : document.createElement("canvas");

/** Whether two keys hold the same items, compared one by one with `===`. */
export function sameItems(first: readonly unknown[], second: readonly unknown[]): boolean {
  return first.length === second.length && first.every((item, index) => item === second[index]);
}

/**
 * A picture drawn once on its own canvas and reused until its key changes, for things that stay the same from
 * frame to frame, such as an arena's floor and obstacles. Keys are compared item by item with `===`, so they hold
 * what the picture depends on: the objects it shows and the numbers that place and size it.
 */
export class CachedPicture {
  private readonly createCanvas: CanvasFactory;
  /** The picture's canvas: undefined until first needed, null if none can be made. */
  private canvas: HTMLCanvasElement | null | undefined;
  private key: readonly unknown[] | null = null;

  constructor(createCanvas: CanvasFactory = documentCanvas) {
    this.createCanvas = createCanvas;
  }

  /**
   * The picture for `key`, `width` × `height` pixels. When the key differs from the last one, `paint` draws it
   * afresh on a cleared canvas with a fresh context state. Null if no canvas or 2D context is available.
   */
  get(key: readonly unknown[], width: number, height: number, paint: (ctx: CanvasRenderingContext2D) => void): HTMLCanvasElement | null {
    if (this.canvas === undefined) {
      this.canvas = this.createCanvas();
      // A browser short of memory may discard a canvas's pixels; it is then painted again when next needed.
      this.canvas?.addEventListener?.("contextrestored", () => {
        this.key = null;
      });
    }

    const canvas = this.canvas;

    if (!canvas) {
      return null;
    }

    if (this.key && sameItems(this.key, key)) {
      return canvas;
    }

    this.key = null;
    // Setting the size clears the canvas and resets its context state, even when the size is unchanged.
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");

    if (!ctx) {
      return null;
    }

    paint(ctx);
    this.key = key;
    return canvas;
  }
}

/**
 * A position for copying a picture: a whole pixel if it is one but for rounding errors, so the copy is exact,
 * and otherwise the position itself, so a moving picture glides smoothly instead of jumping a pixel at a time.
 */
export function copyPosition(position: number): number {
  const whole = Math.round(position);
  return Math.abs(position - whole) < 1e-6 ? whole : position;
}
