import { test, expect, type Page } from "@playwright/test";
import { validateConfig } from "../src/config.ts";

async function prepareSoloGame(page: Page): Promise<void> {
  await page.route("**/config.json", async (route) => {
    const response = await route.fetch();
    const config = validateConfig(await response.json());
    config.bots.count = 0;
    config.arena.obstacleMinCount = 0;
    config.arena.obstacleMaxCount = 0;
    await route.fulfill({ response, json: config });
  });

  await page.addInitScript(() => {
    Math.random = () => 0.5;
    const fillText = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (text, x, y, maxWidth) {
      if (text === "▾ YOU") {
        this.canvas.dataset.playerX = String(x);
        this.canvas.dataset.playerY = String(y);
      }

      if (maxWidth === undefined) {
        fillText.call(this, text, x, y);
      } else {
        fillText.call(this, text, x, y, maxWidth);
      }
    };

    const beginPath = CanvasRenderingContext2D.prototype.beginPath;
    CanvasRenderingContext2D.prototype.beginPath = function () {
      if (this.lineCap === "round") {
        this.canvas.dataset.beamDraws = String(Number(this.canvas.dataset.beamDraws ?? 0) + 1);
      }

      beginPath.call(this);
    };
  });

  await page.goto("/");
  await expect(page.getByRole("button", { name: "Settings" })).toBeEnabled();
  await expect(page.locator(".score-row")).toHaveCount(1);
  await expect(page.locator("#game")).toHaveAttribute("data-player-x", /.+/);
}

async function playerX(page: Page): Promise<number> {
  return page.locator("#game").evaluate((canvas: HTMLCanvasElement) => Number(canvas.dataset.playerX));
}

async function beamDraws(page: Page): Promise<number> {
  return page.locator("#game").evaluate((canvas: HTMLCanvasElement) => Number(canvas.dataset.beamDraws ?? 0));
}

test("movement works and pausing clears held movement keys", async ({ page }) => {
  await prepareSoloGame(page);
  const start = await playerX(page);
  await page.keyboard.down("ArrowUp");
  await expect.poll(() => playerX(page)).toBeLessThan(start - 2);

  await page.keyboard.press("p");
  await expect(page.locator("#match-status")).toHaveText("PAUSED");
  const paused = await playerX(page);
  await page.waitForTimeout(200);
  expect(await playerX(page)).toBe(paused);

  await page.keyboard.press("p");
  await expect(page.locator("#match-status")).toHaveText("IN PROGRESS");
  await page.waitForTimeout(200);
  expect(await playerX(page)).toBe(paused);
  await page.keyboard.up("ArrowUp");
  await page.keyboard.down("w");
  await expect.poll(() => playerX(page)).toBeLessThan(paused - 2);
  await page.keyboard.up("w");
});

test("the space bar renders a laser but does not fire while paused", async ({ page }) => {
  await prepareSoloGame(page);
  await page.keyboard.press("p");
  await expect(page.locator("#match-status")).toHaveText("PAUSED");
  await page.keyboard.press("Space");
  await page.waitForTimeout(200);
  expect(await beamDraws(page)).toBe(0);

  await page.keyboard.press("p");
  await expect(page.locator("#match-status")).toHaveText("IN PROGRESS");
  await page.keyboard.down("Space");
  await expect.poll(() => beamDraws(page)).toBeGreaterThan(0);
  await page.keyboard.up("Space");
  await expect(page.locator(".score-row.is-you .score")).toHaveText("0");
});

test("space activates the focused pause button without firing a laser", async ({ page }) => {
  await prepareSoloGame(page);
  const pause = page.locator("#pause-button");
  await pause.focus();
  await page.keyboard.press("Space");
  await expect(page.locator("#match-status")).toHaveText("PAUSED");
  await page.keyboard.press("Space");
  await expect(page.locator("#match-status")).toHaveText("IN PROGRESS");
  await page.waitForTimeout(200);
  expect(await beamDraws(page)).toBe(0);
});

test("starting a new arena while paused resumes play and resets the score", async ({ page }) => {
  await prepareSoloGame(page);
  await page.keyboard.press("p");
  await expect(page.locator("#match-status")).toHaveText("PAUSED");
  await page.getByRole("button", { name: "NEW ARENA" }).click();
  await expect(page.locator("#match-status")).toHaveText("IN PROGRESS");
  await expect(page.locator("#overlay")).toBeHidden();
  await expect(page.locator("#arena-number")).toHaveText("ARENA 02");
  await expect(page.locator(".score-row")).toHaveCount(1);
  await expect(page.locator(".score-row.is-you .score")).toHaveText("0");
});
