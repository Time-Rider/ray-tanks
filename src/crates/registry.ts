import type { CrateModule } from "./types.ts";

const modules = new Map<string, CrateModule>();

/** Puts a kind of crate in the game. Ids must be unique. */
export function registerCrate(module: CrateModule): void {
  if (modules.has(module.id)) {
    throw new Error(`Crate "${module.id}" is already registered.`);
  }

  modules.set(module.id, module);
}

/** Takes a kind of crate out of the game; crates and modifiers of that kind already in a match are unaffected. */
export function unregisterCrate(id: string): void {
  modules.delete(id);
}

export function crateModule(id: string): CrateModule {
  const module = modules.get(id);

  if (!module) {
    throw new Error(`Unknown crate "${id}".`);
  }

  return module;
}

/** Every kind of crate in the game, in registration order. */
export function crateModules(): CrateModule[] {
  return [...modules.values()];
}
