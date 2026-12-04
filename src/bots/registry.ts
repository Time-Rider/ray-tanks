import type { BrainModule } from "./types.ts";

const modules = new Map<string, BrainModule>();

/** Makes an algorithm selectable. Ids must be unique; registration order is display order. */
export function registerBrain(module: BrainModule): void {
  if (modules.has(module.id)) {
    throw new Error(`Bot algorithm "${module.id}" is already registered.`);
  }

  modules.set(module.id, module);
}

export function brainModule(id: string): BrainModule {
  const module = modules.get(id);

  if (!module) {
    throw new Error(`Unknown bot algorithm "${id}".`);
  }

  return module;
}

export function brainModules(): BrainModule[] {
  return [...modules.values()];
}
