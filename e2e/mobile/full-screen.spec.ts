import { test, expect } from "@playwright/test";

test.beforeEach(async ({ page }, testInfo) => {
  // iPhone browsers cannot show a page element full screen; the emulated iPhones here run in another browser
  // that could, so they are made to behave like iPhones.
  if (testInfo.project.name.startsWith("iphone")) {
    await page.addInitScript(() => {
      Object.defineProperty(Document.prototype, "fullscreenEnabled", { get: () => false });
    });
  }
});

test("tapping Full screen shows the whole arena as large as the screen allows, and tapping again returns", async ({ page }, testInfo) => {
  await page.goto("/");
  await expect(page.locator("#match-status")).toHaveText("READY");
  await page.getByRole("button", { name: "START", exact: true }).tap();
  const button = page.locator("#fullscreen-button");
  await button.tap();
  await expect(page.locator(".arena-frame")).toHaveClass(/is-fullscreen/);
  const native = await page.evaluate(() => document.fullscreenElement !== null);
  expect(native).toBe(!testInfo.project.name.startsWith("iphone"));

  const bar = await page.locator(".arena-top").evaluate((element) => element.getBoundingClientRect().bottom);
  const box = await page.locator("#game").evaluate((canvas) => {
    const rect = canvas.getBoundingClientRect();
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height, windowWidth: innerWidth, windowHeight: innerHeight };
  });
  expect(box.x).toBeGreaterThanOrEqual(-0.5);
  expect(box.y).toBeGreaterThanOrEqual(bar - 0.5);
  expect(box.x + box.width).toBeLessThanOrEqual(box.windowWidth + 0.5);
  expect(box.y + box.height).toBeLessThanOrEqual(box.windowHeight + 0.5);

  // The narrow leaderboard takes a column beside the arena, or in portrait a row under it, without covering it;
  // the arena fills the rest of the width or of the height.
  const scores = await page.getByRole("list", { name: "Scores" }).boundingBox();
  expect(scores).toBeTruthy();
  const column = scores ?? { x: 0, y: 0, width: 0, height: 0 };
  const beside = column.y < box.y + box.height - 0.5 && column.y + column.height > box.y + 0.5;

  if (beside) {
    expect(column.x >= box.x + box.width - 0.5 || column.x + column.width <= box.x + 0.5, "column beside the arena").toBe(true);
  } else {
    expect(column.y).toBeGreaterThanOrEqual(box.y + box.height - 0.5);
  }

  // What is left over is no more than the leaderboard and its margins.
  const margins = 24;
  const fillsWidth = box.windowWidth - box.width <= (beside ? column.width + margins : 1);
  const fillsHeight = box.windowHeight - bar - box.height <= (beside ? 1 : column.height + margins);
  expect(fillsWidth || fillsHeight, JSON.stringify({ box, column, bar })).toBe(true);
  await expect(page.locator("#match-status")).toHaveText("IN PROGRESS");

  await button.tap();
  await expect(page.locator(".arena-frame")).not.toHaveClass(/is-fullscreen/);
  await expect(page.locator("#match-status")).toHaveText("IN PROGRESS");
});
