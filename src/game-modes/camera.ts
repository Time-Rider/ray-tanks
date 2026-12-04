import { RESPAWN_FADE_SECONDS, smoothstep } from "./fog-of-war.ts";
import type { Game, Tank } from "../game.ts";
import type { Vector } from "../geometry.ts";
import type { Camera, View } from "./view.ts";

/** Seconds a camera takes to glide to a new position, such as a respawn or another tank to follow. */
export const GLIDE_SECONDS = RESPAWN_FADE_SECONDS;

/**
 * Half the width and height, in arena units, of a view that shows `extent` units on each side of its center
 * along its shorter side, for a screen whose width is `aspect` times its height.
 */
export function viewHalfSize(extent: number, aspect: number): Vector {
  return aspect >= 1 ? { x: extent * aspect, y: extent } : { x: extent, y: extent / aspect };
}

/**
 * Keeps a tank in the center of the view, at a zoom that shows `extent` units around it in every direction.
 * The map keeps its orientation; only the position follows the tank. When the tank respawns, or the camera
 * is told to follow another tank, the view glides there from where it is instead of jumping. Everything
 * depends on the game time, so the view stays still while the game is paused.
 */
export class FollowCamera implements Camera {
  private readonly game: Game;
  private readonly extent: number;
  private target: Tank;
  private spawnedAt: number;
  /** The center last shown, where a glide starts from. */
  private shown: Vector;
  private glide: { from: Vector; start: number } | null = null;

  constructor(game: Game, extent: number, targetId = 0) {
    if (!Number.isFinite(extent) || extent <= 0) {
      throw new RangeError("A follow camera needs a positive extent.");
    }

    this.game = game;
    this.extent = extent;
    this.target = this.tank(targetId);
    this.spawnedAt = this.target.spawnedAt;
    this.shown = { ...this.target.position };
  }

  /** The tank being followed. */
  get targetId(): number {
    return this.target.id;
  }

  /** Follows tank `id` from now on, gliding over from the current view. */
  follow(id: number): void {
    const tank = this.tank(id);

    if (tank !== this.target) {
      this.target = tank;
      this.spawnedAt = tank.spawnedAt;
      this.glide = { from: this.shown, start: this.game.time };
    }
  }

  /** The point in the middle of the view: the tank, or on the way to it during a glide. */
  center(): Vector {
    const { target } = this;

    if (target.spawnedAt !== this.spawnedAt) {
      // The view was last on the spot where the tank was destroyed; glide from there as it respawns.
      this.spawnedAt = target.spawnedAt;
      this.glide = { from: this.shown, start: target.spawnedAt };
    }

    const progress = this.glide ? smoothstep(0, 1, (this.game.time - this.glide.start) / GLIDE_SECONDS) : 1;

    if (!this.glide || progress >= 1) {
      this.glide = null;
      this.shown = { ...target.position };
    } else {
      this.shown = {
        x: this.glide.from.x + (target.position.x - this.glide.from.x) * progress,
        y: this.glide.from.y + (target.position.y - this.glide.from.y) * progress
      };
    }

    return { ...this.shown };
  }

  view(pixelWidth: number, pixelHeight: number): View {
    const center = this.center();
    // The same scale on both axes, so the map is not stretched; the extent fits the shorter side.
    const half = viewHalfSize(this.extent, pixelWidth / pixelHeight);
    return {
      world: { x: center.x - half.x, y: center.y - half.y, width: half.x * 2, height: half.y * 2 },
      screen: { x: 0, y: 0, width: pixelWidth, height: pixelHeight }
    };
  }

  private tank(id: number): Tank {
    const tank = this.game.tanks.find((item) => item.id === id);

    if (!tank) {
      throw new Error(`A follow camera needs a tank to follow; there is no tank ${id}.`);
    }

    return tank;
  }
}
