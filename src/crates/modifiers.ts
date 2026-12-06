import type { GameConfig } from "../config.ts";
import type { CrateModule, Modifier } from "./types.ts";

/**
 * A tank's one modifier slot. A tank that picks up a crate gets its modifier, replacing any it held. The modifier
 * then runs out with the tank's shots or over time; timed modifiers only run while the tank is alive.
 */

/** A fresh modifier from a crate, lasting as long as the settings say. */
export function modifierFrom(crate: CrateModule, settings: GameConfig["crates"]): Modifier {
  return { crate, left: crate.lasts === "shots" ? settings.effectShots : settings.effectSeconds };
}

/** A modifier after `dt` seconds of its tank's life: timed ones run down, and are gone (null) when they run out. */
export function tickModifier(modifier: Modifier, dt: number): Modifier | null {
  if (modifier.crate.lasts !== "seconds") {
    return modifier;
  }

  modifier.left -= dt;
  return modifier.left > 1e-9 ? modifier : null;
}

/** A modifier after its tank fires: shot-limited ones lose a shot, and are gone (null) after the last. */
export function spendShot(modifier: Modifier): Modifier | null {
  if (modifier.crate.lasts !== "shots") {
    return modifier;
  }

  modifier.left -= 1;
  return modifier.left > 0 ? modifier : null;
}

/** Seconds a cloaked tank takes to fade from sight once it is no longer given away. */
export const CLOAK_FADE_SECONDS = 0.5;

/**
 * How visible a tank is to others, from 0 to 1, at game time `time`: fully, unless its modifier cloaks it; then
 * only until `exposedUntil` (after it gave itself away), fading out after that.
 */
export function cloakVisibility(modifier: Modifier | null, exposedUntil: number, time: number): number {
  if (!modifier?.crate.cloak) {
    return 1;
  }

  return Math.min(1, Math.max(0, 1 - (time - exposedUntil) / CLOAK_FADE_SECONDS));
}

/** What is left of a modifier when its tank is destroyed: nothing if modifiers reset on death. */
export function survivingDeath(modifier: Modifier, settings: GameConfig["crates"]): Modifier | null {
  return settings.resetOnDeath ? null : modifier;
}
