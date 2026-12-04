export const MIN_LEVEL = 1;
export const MAX_LEVEL = 10;

/**
 * A value that changes with the bot's level: `anchors` give it at levels 1, 5, and 10, and
 * levels in between (including fractional ones) are interpolated in a straight line.
 */
export function byLevel(level: number, anchors: readonly [number, number, number]): number {
  const clamped = Math.min(MAX_LEVEL, Math.max(MIN_LEVEL, level));
  const [low, middle, high] = anchors;
  return clamped <= 5
    ? low + (middle - low) * (clamped - 1) / 4
    : middle + (high - middle) * (clamped - 5) / 5;
}

/**
 * Like `byLevel`, but each level step multiplies the value by the same factor (anchors must be
 * positive). Suits values whose effect is proportional, such as aiming error: the chance to hit
 * grows as the error shrinks, so equal factors give more even steps in strength.
 */
export function byLevelScaled(level: number, anchors: readonly [number, number, number]): number {
  const [low, middle, high] = anchors;
  return Math.exp(byLevel(level, [Math.log(low), Math.log(middle), Math.log(high)]));
}
