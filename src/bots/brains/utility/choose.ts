import type { Random } from "../../../arena.ts";

/**
 * Picks an option by score. With `sloppiness` 0 the best always wins; higher values give
 * lower-scoring options a growing chance (a "softmax" choice).
 */
export function choose<T>(options: readonly T[], score: (option: T) => number, sloppiness: number, random: Random): T | null {
  if (!options.length) {
    return null;
  }

  const scores = options.map(score);
  const best = Math.max(...scores);

  if (sloppiness <= 0.001) {
    return options[scores.indexOf(best)];
  }

  const weights = scores.map((value) => Math.exp((value - best) / sloppiness));
  let pick = random() * weights.reduce((sum, weight) => sum + weight, 0);

  for (let index = 0; index < options.length; index++) {
    pick -= weights[index];

    if (pick <= 0) {
      return options[index];
    }
  }

  return options[options.length - 1];
}
