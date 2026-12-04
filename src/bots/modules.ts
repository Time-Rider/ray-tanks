/**
 * The built-in bot algorithms. To add one, create a module (one or more files exporting a
 * `BrainModule`) and add it to this list; it then appears in Settings automatically.
 */
import { pursuit } from "./brains/pursuit.ts";
import { randomWalk } from "./brains/random-walk.ts";
import { utility } from "./brains/utility/index.ts";
import { brainModules, registerBrain } from "./registry.ts";
import type { BrainModule } from "./types.ts";

export const BUILT_IN_BRAINS: readonly BrainModule[] = [utility, randomWalk, pursuit];
export const DEFAULT_ALGORITHM = utility.id;

// Registering is skipped for modules already present, so reloading this file is harmless.
for (const module of BUILT_IN_BRAINS) {
  if (!brainModules().some((registered) => registered.id === module.id)) {
    registerBrain(module);
  }
}

export { brainModule, brainModules, registerBrain } from "./registry.ts";
