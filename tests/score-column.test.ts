import { test } from "node:test";
import assert from "node:assert/strict";
import { scoreColumn, type ColumnLine } from "../src/score-column.ts";

/** A column as text: pilots by place (from 1), the player in brackets, and "+N" lines. */
function show(lines: ColumnLine[], player: number): string {
  return lines.map((line) => line.kind === "more" ? `+${line.count}` : line.place === player ? `[${line.place + 1}]` : String(line.place + 1)).join(" ");
}

// Room for 8 pilots and a "+N" line, or 7 pilots and two "+N" lines: 8 × 28 + 16 pixels.
const room = 8 * 28 + 16;

test("when every pilot fits, the column shows them all", () => {
  assert.equal(show(scoreColumn(4, 1, room, 28, 16), 1), "1 [2] 3 4");
  assert.equal(show(scoreColumn(8, 7, 8 * 28, 28, 16), 7), "1 2 3 4 5 6 7 [8]");
});

test("with the player among the top pilots, the rest are counted below", () => {
  assert.equal(show(scoreColumn(12, 2, room, 28, 16), 2), "1 2 [3] 4 5 6 7 8 +4");
  assert.equal(show(scoreColumn(12, 7, room, 28, 16), 7), "1 2 3 4 5 6 7 [8] +4");
});

test("with the player further down, those between and those below are counted around them", () => {
  assert.equal(show(scoreColumn(12, 8, room + 16, 28, 16), 8), "1 2 3 4 5 6 7 +1 [9] +3");
  // Last: nothing below, so one "+N" line.
  assert.equal(show(scoreColumn(12, 11, room, 28, 16), 11), "1 2 3 4 5 6 7 +4 [12]");
});

test("a column with little room still shows the player", () => {
  assert.equal(show(scoreColumn(12, 11, 40, 28, 16), 11), "+11 [12]");
  assert.equal(show(scoreColumn(12, 0, 40, 28, 16), 0), "[1] +11");
  assert.equal(show(scoreColumn(12, 5, 60, 28, 16), 5), "+5 [6] +6");
});
