import type { Vector } from "../geometry.ts";
import type { ArenaLayer } from "../render.ts";

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * A view shows the `world` rectangle (arena units) in the `screen` rectangle (canvas pixels), stretched to fit.
 * The main arena view shows the whole arena on the whole canvas; minimaps, follow cameras, or picture-in-picture
 * views are other views rendered by the same scene code.
 */
export interface View {
  world: Rect;
  screen: Rect;
}

/** A view of the whole arena filling a canvas of the given pixel size. */
export function arenaView(arena: { width: number; height: number }, pixelWidth: number, pixelHeight: number): View {
  return {
    world: { x: 0, y: 0, width: arena.width, height: arena.height },
    screen: { x: 0, y: 0, width: pixelWidth, height: pixelHeight }
  };
}

/** Canvas pixels per arena unit along each axis. */
export function viewScale(view: View): Vector {
  return {
    x: view.screen.width / view.world.width,
    y: view.screen.height / view.world.height
  };
}

/** Sets the context transform so drawing in arena units lands in the view's screen rectangle. */
export function applyView(ctx: CanvasRenderingContext2D, view: View): void {
  const scale = viewScale(view);
  ctx.setTransform(scale.x, 0, 0, scale.y, view.screen.x - view.world.x * scale.x, view.screen.y - view.world.y * scale.y);
}

/** Chooses which part of the world a canvas of the given pixel size shows, such as one following a tank. */
export interface Camera {
  view(pixelWidth: number, pixelHeight: number): View;
}

/** Draws a game mode's whole screen onto a canvas of the given pixel size, such as a scope with instruments. */
export interface Display {
  /** `arenaLayer`, if given, is the canvas's cached arena, for drawing scenes of the game. */
  draw(ctx: CanvasRenderingContext2D, pixelWidth: number, pixelHeight: number, arenaLayer?: ArenaLayer): void;
}
