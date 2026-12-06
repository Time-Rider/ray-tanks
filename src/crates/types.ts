import type { Segment, Vector } from "../geometry.ts";
import type { LaserTarget } from "../laser.ts";
import type { Random } from "../arena.ts";
import type { Firing } from "../shot.ts";

/** Whether a crate's modifier helps or hinders the tank that picks it up. */
export type CrateEffect = "good" | "bad";

/**
 * How a crate's modifier runs out: after a number of the tank's shots (Settings: Lasting shots), or after a time
 * (Settings: Lasting time).
 */
export type CrateDuration = "shots" | "seconds";

/**
 * One kind of crate: the modifier it holds. Each kind lives in its own file (or folder) in `kinds/` and is listed
 * in `modules.ts`; removing it from the list takes it out of the game.
 */
export interface CrateModule {
  /** Unique id. */
  id: string;
  /** Name, for menus and debugging; players only see `symbol`. */
  name: string;
  description: string;
  effect: CrateEffect;
  lasts: CrateDuration;
  /** One or two characters shown under a tank holding the modifier, before what is left of it. */
  symbol: string;

  // Hooks: how the modifier changes play for the tank holding it, the player's or a bot's alike. Each is optional;
  // without it the tank plays normally.

  /** Replaces the holder's shot: returns the beams and explosions fired instead of the normal laser. */
  fire?: Firing;
  /** Multiplies the holder's reload time (the shot cooldown) after each shot. */
  reload?: number;
  /** Turns each of the holder's shots off its aim by the angle returned, in radians (positive is clockwise). */
  aim?: (random: Random) => number;
  /**
   * Bends each wall bounce of the holder's beams: given the proper outgoing direction and the wall's normal on the
   * side the beam leaves from, returns the direction taken instead.
   */
  bounce?: (reflected: Vector, normal: Vector, random: Random) => Vector;
  /** Multiplies the holder's driving (forward and reverse) and turning speeds. */
  speed?: { drive: number; turn: number };
  /** The next shot to reach the holder stops on it and does no harm, beams and explosions alike; that uses it up. */
  shield?: boolean;
  /** Beams bounce off the holder as off a round wall, and then belong to it (see `LaserTarget.deflect`). */
  mirror?: boolean;
  /**
   * Others cannot see the holder, the player's screen and bots alike, except for a while after it fires, collides
   * with a tank, or is destroyed.
   */
  cloak?: boolean;
  /** The holder sees this many phantom enemies that no one else sees (see `MirageField`). */
  mirage?: { phantoms: number };
  /**
   * Draws the holder's gun in place of the normal barrel, when the holder is the player: in the tank's own space
   * (its middle at the origin, facing +x), `radius` being the tank's, at game time `time`.
   */
  drawGun?(ctx: CanvasRenderingContext2D, radius: number, time: number): void;
  /**
   * Draws what the modifier shows its holder, when the holder is the player (bots see nothing of it): under the
   * tanks, in arena units.
   */
  drawForHolder?(ctx: CanvasRenderingContext2D, holder: HolderView): void;
}

/** What `drawForHolder` can see: the player's tank and what the player can see of the arena. */
export interface HolderView {
  id: number;
  position: Vector;
  angle: number;
  color: string;
  tankRadius: number;
  time: number;
  walls: Segment[];
  maxBounces: number;
  /** Other living tanks the player can see (hidden ones are left out), for aiming aids. */
  visibleTargets: LaserTarget[];
}

/** The modifier in a tank's only slot: the kind of crate it came from and how many shots or seconds are left. */
export interface Modifier {
  crate: CrateModule;
  left: number;
}

/** A crate in the arena. What is inside stays hidden from players and bots until a tank picks it up. */
export interface Crate {
  /** Increases with every crate in a match. */
  id: number;
  position: Vector;
  contents: CrateModule;
  /** Game time when it appeared. */
  spawnedAt: number;
  /** Game time when it disappears if nobody picks it up. */
  expiresAt: number;
}
