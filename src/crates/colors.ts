import type { CrateEffect } from "./types.ts";

/**
 * Colors of crates' modifiers wherever they are shown (the badge under the player's tank, the bar, the settings):
 * green for good ones, red for bad ones, unlike any tank's or the interface's colors. The same as `--crate-good`
 * and `--crate-bad` in style.css.
 */
export const CRATE_COLORS: Readonly<Record<CrateEffect, string>> = {
  good: "#b0f03c",
  bad: "#ff3d3d"
};
