import type { Tank } from "../game.ts";
import type { View } from "./view.ts";

/**
 * What one viewer can see of the game. The renderer asks it how visible each tank is and lets it draw
 * a shade over the arena, so visibility rules (game modes) stay out of the drawing code.
 */
export interface Perception {
  /** Opacity, from 0 (hidden) to 1 (fully visible), of a tank, its label, or its respawn countdown. */
  tankVisibility(tank: Tank): number;
  /**
   * Draws over the arena floor and obstacles, beneath beams and tanks. The context is already transformed to
   * arena units for `view` and clipped to its screen rectangle.
   */
  drawShade?(ctx: CanvasRenderingContext2D, view: View): void;
}

/** Everything is visible: the original game. */
export const FULL_VISIBILITY: Perception = {
  tankVisibility: () => 1
};
