/** A call made on a recording canvas context, with the styles in effect when it was made. */
export interface RecordedCall {
  method: string;
  args: unknown[];
  fillStyle: unknown;
  strokeStyle: unknown;
}

/** A 2D context that records its calls; gradients are stubs, and properties keep what is assigned to them. */
export function recordingContext(): { context: CanvasRenderingContext2D; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const state: Record<string | symbol, unknown> = { fillStyle: "", strokeStyle: "", globalAlpha: 1 };
  const context = new Proxy({} as CanvasRenderingContext2D, {
    get(_target, property) {
      if (property === "createRadialGradient" || property === "createLinearGradient") {
        return () => ({ addColorStop: () => {} });
      }

      if (property in state) {
        return state[property];
      }

      return (...args: unknown[]) => {
        calls.push({ method: String(property), args, fillStyle: state.fillStyle, strokeStyle: state.strokeStyle });
      };
    },
    set(_target, property, value) {
      state[property] = value;
      return true;
    }
  });
  return { context, calls };
}

/** A stand-in canvas whose 2D context is `context`; it records each size it is given. */
export function fakeCanvas(context: unknown = recordingContext().context): {
  canvas: HTMLCanvasElement; sizes: [number, number][];
} {
  const sizes: [number, number][] = [];
  const target = { width: 0, height: 0, getContext: (kind: string) => kind === "2d" ? context : null };
  const canvas = new Proxy(target, {
    set(object, property, value) {
      Reflect.set(object, property, value);

      if (property === "height") {
        sizes.push([object.width, value]);
      }

      return true;
    }
  });
  return { canvas: canvas as unknown as HTMLCanvasElement, sizes };
}
