import { test } from "node:test";
import assert from "node:assert/strict";
import { applyView, arenaView, viewScale } from "../src/game-modes/view.ts";

test("an arena view shows the whole arena on the whole canvas", () => {
  const view = arenaView({ width: 1200, height: 720 }, 600, 360);
  assert.deepEqual(view.world, { x: 0, y: 0, width: 1200, height: 720 });
  assert.deepEqual(view.screen, { x: 0, y: 0, width: 600, height: 360 });
  assert.deepEqual(viewScale(view), { x: 0.5, y: 0.5 });
});

test("applying a view maps its world rectangle onto its screen rectangle", () => {
  const calls: number[][] = [];
  const ctx = { setTransform: (...args: number[]) => calls.push(args) } as unknown as CanvasRenderingContext2D;
  const view = { world: { x: 100, y: 50, width: 200, height: 100 }, screen: { x: 10, y: 20, width: 400, height: 300 } };
  applyView(ctx, view);
  const [a, b, c, d, e, f] = calls[0];
  assert.deepEqual([b, c], [0, 0]);
  const map = (x: number, y: number) => [a * x + e, d * y + f];
  assert.deepEqual(map(100, 50), [10, 20]);
  assert.deepEqual(map(300, 150), [410, 320]);
});
