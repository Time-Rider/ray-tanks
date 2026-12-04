import { byLevel } from "../level.ts";

/**
 * Level settings shared by the two original algorithms. Level 5 matches the original
 * defaults (aim chance 0.7, aim error 0.18 radians).
 */
export function classicSkill(level: number): { aimChance: number; aimError: number } {
  return {
    aimChance: byLevel(level, [0.3, 0.7, 1]),
    aimError: byLevel(level, [0.6, 0.18, 0])
  };
}

/** The original bots chose a new plan at random intervals in this range (seconds). */
export const DECISION_SECONDS: readonly [number, number] = [0.7, 2.1];

/**
 * Random walk re-aims at each decision, so deciding more often makes it stronger; its level
 * scales the interval (level 5 keeps the original range).
 */
export function randomWalkDecisionSeconds(level: number): [number, number] {
  const scale = byLevel(level, [1.8, 1, 0.35]);
  return [DECISION_SECONDS[0] * scale, DECISION_SECONDS[1] * scale];
}
