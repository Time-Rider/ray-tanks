import type { GameConfig } from "../config.ts";
import { FogOfWar, type FogSettings } from "./fog-of-war.ts";
import type { Game } from "../game.ts";
import { PeriscopeDisplay } from "./periscope.ts";
import { FULL_VISIBILITY, type Perception } from "./perception.ts";
import type { Display } from "./view.ts";
import { FULL_VISION, type VisionRules } from "../bots/perception.ts";

export type GameModeId = "clear-sight" | "fog-of-war" | "periscope";

export interface GameMode {
  id: GameModeId;
  name: string;
  /** One sentence describing the mode to players. */
  summary: string;
  /** Gameplay tip shown under the arena. */
  tip: string;
  /** Applies the mode's rules to a new game and returns what the player sees of it. Called once per match. */
  setUp(game: Game): Perception;
  /** Vision rules for bots in the match. */
  vision(config: GameConfig): VisionRules;
  /** Memory duration for bots in limited-vision modes; undefined keeps level-based memory. */
  memorySeconds?(config: GameConfig): number;
  /** Draws the mode's own screen for the player; without one the whole arena is shown. */
  createDisplay?(game: Game, perception: Perception): Display;
}

/** Fog of War rules: the player sees through the fog, and so does every bot, each from its own tank. */
function setUpFog(game: Game): Perception {
  return new FogOfWar(game);
}

function fogVision(config: GameConfig): VisionRules {
  return {
    radius: config.fog.visionRadius,
    revealRadius: config.fog.revealWidth / 2,
    revealSeconds: config.fog.revealSeconds
  };
}

export const GAME_MODES: readonly GameMode[] = [
  {
    id: "clear-sight",
    name: "Clear Sight",
    summary: "The whole arena and every tank are always visible.",
    tip: "Use the walls to hit enemies around corners.",
    setUp: () => FULL_VISIBILITY,
    vision: () => FULL_VISION
  },
  {
    id: "fog-of-war",
    name: "Fog of War",
    summary: "Fog hides tanks beyond each tank's vision radius, for you and the bots; every laser cuts a path through it.",
    tip: "Every shot cuts through the fog and reveals its shooter to everyone, including you to the bots.",
    setUp: setUpFog,
    vision: fogVision,
    memorySeconds: (config) => config.fog.botMemorySeconds
  },
  {
    id: "periscope",
    name: "Periscope",
    summary: "A close-up scope follows your tank; a tactical map of the fog, edge arrows, and a kill cam help you find the enemy.",
    tip: "Arrows on the scope's rim point to enemies you have seen; every shot shows up on the tactical map.",
    setUp(game) {
      const sight = periscopeSight(game.config);
      const vision = new FogOfWar(game, 0, undefined, sight);
      game.watch(0, vision, game.config.fog.botMemorySeconds);
      return vision;
    },
    vision(config) {
      const { visionRadius, revealWidth, revealSeconds } = periscopeSight(config);
      return { radius: visionRadius, revealRadius: revealWidth / 2, revealSeconds };
    },
    memorySeconds: (config) => config.fog.botMemorySeconds,
    createDisplay: (game) => new PeriscopeDisplay(game)
  }
];

/**
 * Fog of War settings for Periscope: clear up to the scope's reach, plus a tank radius because a tank partly
 * inside the scope is visible in it.
 */
export function periscopeSight(config: GameConfig): FogSettings {
  return { ...config.fog, visionRadius: config.periscope.viewRadius + config.tank.radius };
}

export const DEFAULT_GAME_MODE: GameModeId = "clear-sight";

export function gameMode(id: string): GameMode {
  const mode = GAME_MODES.find((item) => item.id === id);

  if (!mode) {
    throw new Error(`Unknown game mode: ${id}.`);
  }

  return mode;
}
