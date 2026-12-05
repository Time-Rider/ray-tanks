import { test } from "node:test";
import assert from "node:assert/strict";
import { CachedPicture, copyPosition, documentCanvas } from "../src/cached-picture.ts";
import { fakeCanvas } from "./canvas-helpers.ts";

test("a cached picture is painted once per key and reused until the key changes", () => {
  const { canvas, sizes } = fakeCanvas();
  let created = 0;
  const picture = new CachedPicture(() => {
    created++;
    return canvas;
  });
  const painted: unknown[] = [];
  const paint = (ctx: CanvasRenderingContext2D) => painted.push(ctx);
  const arena = {};

  assert.equal(picture.get([arena, 2], 30, 20, paint), canvas);
  assert.equal(picture.get([arena, 2], 30, 20, paint), canvas);
  assert.equal(painted.length, 1);
  assert.deepEqual(sizes, [[30, 20]]);

  // Any item of the key changing repaints it, on the same canvas, cleared by setting its size.
  assert.equal(picture.get([arena, 3], 45, 30, paint), canvas);
  assert.equal(picture.get([{}, 3], 45, 30, paint), canvas);
  assert.equal(picture.get([{}, 3, 1], 45, 30, paint), canvas);
  assert.equal(painted.length, 4);
  assert.deepEqual(sizes, [[30, 20], [45, 30], [45, 30], [45, 30]]);
  assert.equal(created, 1);
});

test("a cached picture is unavailable without a canvas or a 2D context, and then paints nothing", () => {
  let painted = 0;
  let created = 0;
  const none = new CachedPicture(() => {
    created++;
    return null;
  });
  assert.equal(none.get([1], 10, 10, () => painted++), null);
  assert.equal(none.get([1], 10, 10, () => painted++), null);
  // The factory is asked once: without a canvas the picture is never cached.
  assert.equal(created, 1);

  const { canvas } = fakeCanvas(null);
  const contextless = new CachedPicture(() => canvas);
  assert.equal(contextless.get([1], 10, 10, () => painted++), null);
  assert.equal(painted, 0);
});

test("without a document, such as in unit tests, no canvas is made for cached pictures", () => {
  assert.equal(typeof document, "undefined");
  assert.equal(documentCanvas(), null);
});

test("pictures are copied to whole pixels when they are there but for rounding, and between pixels otherwise", () => {
  assert.equal(copyPosition(-48), -48);
  assert.equal(copyPosition(0.1 + 0.2 - 0.3), 0);
  assert.equal(copyPosition(12 - 1e-9), 12);
  assert.equal(copyPosition(12.25), 12.25);
  assert.equal(copyPosition(-3.5), -3.5);
});
