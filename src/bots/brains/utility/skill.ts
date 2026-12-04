import { byLevel, byLevelScaled } from "../../level.ts";

/** Everything the level changes in the Utility AI. Weaker levels think slower, see less, and aim worse. */
export interface UtilitySkill {
  /** Seconds between decisions: the bot's reaction time. */
  thinkSeconds: number;
  /** Largest random aiming error, in radians. */
  aimError: number;
  /** Seconds the bot hesitates after lining up a shot before it fires. */
  fireDelay: number;
  /** Most wall bounces the bot plans shots with. */
  plannedBounces: number;
  /** How often the bot settles for a worse option: 0 always picks the best. */
  sloppiness: number;
  /** Smallest estimated chance of hitting that is worth a shot. */
  minHitChance: number;
  /** How much the bot avoids places where opponents can hit it. */
  caution: number;
  /** 0–1: how much the bot uses opponents' reload timing (attack while they reload, hide while it does). */
  timing: number;
  /** How many positions the bot compares when deciding where to go. */
  candidates: number;
  /** Whether the bot reads the arena's lines of fire (exposure maps) or only straight lines. */
  readsLinesOfFire: boolean;
  /** Whether the bot turns toward its next shot while waiting to reload. */
  preAims: boolean;
}

export function utilitySkill(level: number, laserBounces: number): UtilitySkill {
  return {
    thinkSeconds: byLevelScaled(level, [1.1, 0.45, 0.12]),
    aimError: byLevelScaled(level, [0.85, 0.16, 0.03]),
    fireDelay: byLevel(level, [0.8, 0.25, 0]),
    plannedBounces: Math.min(laserBounces, level < 2.5 ? 0 : level < 5.5 ? 1 : level < 8.5 ? 2 : 3),
    sloppiness: byLevel(level, [0.4, 0.15, 0.02]),
    minHitChance: byLevel(level, [0.05, 0.2, 0.45]),
    caution: byLevel(level, [0, 0.6, 1.2]),
    timing: byLevel(level, [0, 0.4, 1]),
    candidates: Math.round(byLevel(level, [8, 16, 24])),
    readsLinesOfFire: level >= 3,
    preAims: level >= 4
  };
}
