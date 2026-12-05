import { test, expect, type Page } from "@playwright/test";
import { chooseMode } from "./ui-helpers.ts";

// Every frame of the game canvas starts by clearing the view, so clearing it counts the frames drawn.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const clearRect = CanvasRenderingContext2D.prototype.clearRect;
    CanvasRenderingContext2D.prototype.clearRect = function (...args: Parameters<typeof clearRect>) {
      if (this.canvas.id === "game") {
        this.canvas.dataset.frames = String(Number(this.canvas.dataset.frames ?? 0) + 1);
      }

      clearRect.apply(this, args);
    };
  });
});

async function framesDuring(page: Page, milliseconds: number): Promise<number> {
  await page.locator("#game").evaluate((canvas: HTMLCanvasElement) => {
    canvas.dataset.frames = "0";
  });
  await page.waitForTimeout(milliseconds);
  return page.locator("#game").evaluate((canvas: HTMLCanvasElement) => Number(canvas.dataset.frames ?? 0));
}

test("a paused match is not drawn again until something on it changes", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("#match-status")).toHaveText("READY");
  // Waiting to start, the arena is drawn once and then left as it is.
  await expect.poll(() => page.locator("#game").evaluate((canvas: HTMLCanvasElement) => canvas.dataset.frames)).toBeTruthy();
  expect(await framesDuring(page, 500)).toBe(0);

  await page.getByRole("button", { name: "START", exact: true }).click();
  expect(await framesDuring(page, 500)).toBeGreaterThan(5);

  await page.keyboard.press("p");
  await expect(page.locator("#match-status")).toHaveText("PAUSED");
  await page.waitForTimeout(100);
  expect(await framesDuring(page, 500)).toBe(0);

  // A new canvas size is drawn at once, even while paused.
  await page.locator("#game").evaluate((canvas: HTMLCanvasElement) => {
    canvas.dataset.frames = "0";
  });
  const viewport = page.viewportSize();
  await page.setViewportSize({ width: (viewport?.width ?? 1280) - 200, height: viewport?.height ?? 720 });
  await expect.poll(() => page.locator("#game").evaluate((canvas: HTMLCanvasElement) => Number(canvas.dataset.frames))).toBeGreaterThan(0);
  const size = await page.locator("#game").evaluate((canvas: HTMLCanvasElement) => [canvas.width, canvas.clientWidth]);
  expect(size[0]).toBe(Math.round(size[1] * await page.evaluate(() => devicePixelRatio)));
  expect(await framesDuring(page, 300)).toBe(0);

  await page.keyboard.press("p");
  await expect(page.locator("#match-status")).toHaveText("IN PROGRESS");
  expect(await framesDuring(page, 500)).toBeGreaterThan(5);
});

test("in Periscope, too, a paused match is drawn once and then left as it is", async ({ page }) => {
  await page.goto("/");
  await chooseMode(page, "periscope");
  await expect(page.locator("#match-status")).toHaveText("READY");
  await page.waitForTimeout(100);
  expect(await framesDuring(page, 500)).toBe(0);
  await page.getByRole("button", { name: "START", exact: true }).click();
  expect(await framesDuring(page, 500)).toBeGreaterThan(5);
});
