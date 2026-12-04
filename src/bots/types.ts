import type { Arena, Random } from "../arena.ts";
import type { GameConfig } from "../config.ts";
import type { Vector } from "../geometry.ts";
import type { BotServices } from "./services/index.ts";

/**
 * A bot's virtual gamepad: the same inputs the player has. Drive and turn range from -1 to 1
 * (like an analogue stick); the game applies the same speed and turn limits to everyone.
 */
export interface BotControls {
  drive: number;
  turn: number;
  fire: boolean;
}

export const IDLE: Readonly<BotControls> = { drive: 0, turn: 0, fire: false };

/** How one bot plays. Every bot can have its own profile. */
export interface BotProfile {
  /** Id of a registered algorithm. */
  algorithm: string;
  /** 1 (weakest) to 10 (strongest). */
  level: number;
  /** Preferred fighting distance: 0 close, 1 far. Only used by algorithms with personality. */
  distance: number;
  /** 0 holds a position, 1 keeps moving. Only used by algorithms with personality. */
  activity: number;
}

/** What a bot knows about itself. */
export interface SelfState {
  id: number;
  position: Vector;
  angle: number;
  /** Seconds until this bot can fire again. */
  cooldown: number;
  /** Seconds of spawn protection left. */
  protection: number;
  /** Whether the previous movement input moved the tank (false when blocked). */
  moved: boolean;
}

/** What a bot knows about another tank: seen now, or remembered from earlier. */
export interface KnownTank {
  id: number;
  /** Where it is now if visible, otherwise where it was last seen. */
  position: Vector;
  angle: number;
  visible: boolean;
  /** Game time when it was last seen. */
  seenAt: number;
  /** Whether it was spawn-protected when last seen, and still is as far as the bot can tell. */
  protected: boolean;
  /** Estimated seconds until it can fire, judged from when it was last seen firing. */
  readyIn: number;
}

/** Everything a brain may use when deciding. It never sees the game itself. */
export interface BotContext {
  time: number;
  dt: number;
  /** Effective level, possibly fractional and lowered by adaptive difficulty. */
  level: number;
  profile: BotProfile;
  self: SelfState;
  /** Living opponents the bot currently sees or remembers. */
  enemies: KnownTank[];
  config: GameConfig;
  arena: Arena;
  services: BotServices;
  random: Random;
}

/** What a brain is doing, for debugging displays and tuning tools. */
export interface BrainState {
  /** A short word for the current activity, e.g. "aiming" or "moving". */
  activity: string;
  targetId: number | null;
  /** Where the bot is heading, if anywhere. */
  goal: Vector | null;
}

export interface Brain {
  /** Called every simulation step while the bot's tank is alive. */
  update(context: BotContext): BotControls;
  /** Called when the bot's tank respawns, to drop plans from its previous life. */
  reset?(): void;
  /** Optional description of the current plan. */
  describe?(): BrainState;
}

/** A pluggable bot algorithm. Register it in `modules.ts` to make it selectable. */
export interface BrainModule {
  id: string;
  name: string;
  description: string;
  /** Whether the Distance and Activity personality settings affect this algorithm. */
  usesPersonality: boolean;
  /** A new brain for one bot. Brains keep their own state; randomness comes from the context. */
  create(): Brain;
}
