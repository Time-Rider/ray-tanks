/**
 * The built-in crates. To add one, create a module in `kinds/` (one or more files exporting a `CrateModule`) and
 * add it to this list; to remove one, take it off the list (and delete its files).
 */
import { ballast } from "./kinds/ballast.ts";
import { cloak } from "./kinds/cloak.ts";
import { firecracker } from "./kinds/firecracker.ts";
import { jammedAim } from "./kinds/jammed-aim.ts";
import { megabeam } from "./kinds/megabeam.ts";
import { microbeam } from "./kinds/microbeam.ts";
import { mirage } from "./kinds/mirage.ts";
import { mirrorHull } from "./kinds/mirror-hull.ts";
import { overclock } from "./kinds/overclock.ts";
import { overheat } from "./kinds/overheat.ts";
import { shield } from "./kinds/shield.ts";
import { sight } from "./kinds/sight.ts";
import { skew } from "./kinds/skew.ts";
import { trident } from "./kinds/trident.ts";
import { turbo } from "./kinds/turbo.ts";
import { twinBeam } from "./kinds/twin-beam.ts";
import { crateModules, registerCrate } from "./registry.ts";
import type { CrateModule } from "./types.ts";

export const BUILT_IN_CRATES: readonly CrateModule[] = [
  // Good, lasting shots: they change the shot.
  firecracker, megabeam, twinBeam, trident,
  // Good, lasting a time.
  sight, shield, mirrorHull, turbo, cloak, overclock,
  // Bad.
  jammedAim, overheat, ballast, mirage, microbeam, skew
];

// Registering is skipped for modules already present, so reloading this file is harmless.
for (const module of BUILT_IN_CRATES) {
  if (!crateModules().some((registered) => registered.id === module.id)) {
    registerCrate(module);
  }
}

export { crateModule, crateModules, registerCrate, unregisterCrate } from "./registry.ts";
