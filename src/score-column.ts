/**
 * The narrow leaderboard shown beside the arena in full screen: pilots best first, as many as fit. Those left
 * out are counted on a "+N" line, and the player always stays in view, below the top pilots if need be.
 */

/** A line of the column: a pilot (their place in the order, from 0) or how many pilots are left out there. */
export type ColumnLine = { kind: "pilot"; place: number } | { kind: "more"; count: number };

/**
 * The lines for `count` pilots, the player at `player` (a place, from 0), in `space` pixels where a pilot's line
 * takes `pilotHeight` and a "+N" line `moreHeight`.
 *
 * Everyone fits: every pilot. The player among the pilots that fit above a "+N" line: those pilots, then "+N" for
 * the rest. The player further down: the top pilots, "+N" for those between, the player, and "+N" for those below.
 */
export function scoreColumn(count: number, player: number, space: number, pilotHeight: number, moreHeight: number): ColumnLine[] {
  const pilots = (first: number, last: number): ColumnLine[] =>
    Array.from({ length: Math.max(0, last - first) }, (_, index) => ({ kind: "pilot", place: first + index }));

  if (count * pilotHeight <= space) {
    return pilots(0, count);
  }

  const top = Math.max(0, Math.floor((space - moreHeight) / pilotHeight));

  if (player < top) {
    return [...pilots(0, top), { kind: "more", count: count - top }];
  }

  const below = count - 1 - player;
  const reserved = pilotHeight + moreHeight * (below > 0 ? 2 : 1);
  const shown = Math.min(player, Math.max(0, Math.floor((space - reserved) / pilotHeight)));
  const lines: ColumnLine[] = [...pilots(0, shown)];

  if (player > shown) {
    lines.push({ kind: "more", count: player - shown });
  }

  lines.push({ kind: "pilot", place: player });

  if (below > 0) {
    lines.push({ kind: "more", count: below });
  }

  return lines;
}
