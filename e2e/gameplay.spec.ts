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
  await startMatch(page);
}

/** A new arena waits on the ready overlay until Start is pressed. */
async function startMatch(page: Page): Promise<void> {
  await expect(page.locator("#match-status")).toHaveText("READY");
  await page.getByRole("button", { name: "START", exact: true }).click();
  await expect(page.locator("#match-status")).toHaveText("IN PROGRESS");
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

test("moving the focus to a control outside the arena pauses, and Space on the focused pause button resumes without firing", async ({ page }) => {
  await prepareSoloGame(page);
  await page.getByRole("button", { name: "Settings" }).focus();
  await expect(page.locator("#match-status")).toHaveText("PAUSED");
  // The pause button is on the arena's bar: focusing it keeps the match as it is.
  const pause = page.locator("#pause-button");
  await pause.focus();
  await expect(page.locator("#match-status")).toHaveText("PAUSED");
  await page.keyboard.press("Space");
  await expect(page.locator("#match-status")).toHaveText("IN PROGRESS");
  await expect(page.getByRole("group", { name: "Tank combat arena" })).toBeFocused();
  await page.waitForTimeout(200);
  expect(await beamDraws(page)).toBe(0);
});

test("the match pauses when the arena loses focus, and the overlay's Resume button continues it", async ({ page }) => {
  await prepareSoloGame(page);
  const status = page.locator("#match-status");
  const overlayButton = page.locator("#overlay-button");

  // Clicking outside the arena.
  await page.mouse.click(5, 300);
  await expect(status).toHaveText("PAUSED");
  await expect(page.locator("#overlay")).toBeVisible();
  await expect(page.locator("#overlay-title")).toHaveText("PAUSED");
  await expect(page.locator("#overlay-message")).toHaveText("Press Resume or P to continue.");
  await expect(overlayButton).toHaveText("RESUME");
  const x = await playerX(page);
  await page.keyboard.down("ArrowUp");
  await page.waitForTimeout(200);
  await page.keyboard.up("ArrowUp");
  expect(await playerX(page)).toBe(x);
  await page.getByRole("button", { name: "RESUME", exact: true }).click();
  await expect(status).toHaveText("IN PROGRESS");
  await expect(page.getByRole("group", { name: "Tank combat arena" })).toBeFocused();

  // Switching to another window, and hiding the tab.
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await expect(status).toHaveText("PAUSED");
  await overlayButton.click();
  await expect(status).toHaveText("IN PROGRESS");
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(status).toHaveText("PAUSED");

  // P resumes as well; a new arena shows the same overlay button as START.
  await page.keyboard.press("p");
  await expect(status).toHaveText("IN PROGRESS");
  await page.getByRole("button", { name: "NEW ARENA" }).click();
  await expect(overlayButton).toHaveText("START");
});

test("clicking the pause button pauses once instead of pausing on focus loss and resuming on the click", async ({ page }) => {
  await prepareSoloGame(page);
  const pause = page.locator("#pause-button");
  await pause.click();
  await expect(page.locator("#match-status")).toHaveText("PAUSED");
  await page.waitForTimeout(100);
  await expect(page.locator("#match-status")).toHaveText("PAUSED");
  await pause.click();
  await expect(page.locator("#match-status")).toHaveText("IN PROGRESS");
});

test("a new arena waits for Start, then Space fires instead of clicking New arena again", async ({ page }) => {
  await prepareSoloGame(page);
  await page.keyboard.press("p");
  await expect(page.locator("#match-status")).toHaveText("PAUSED");
  await page.getByRole("button", { name: "NEW ARENA" }).click();
  await expect(page.locator(".arena-frame")).toHaveAttribute("data-arena", "2");
  await expect(page.locator("#match-status")).toHaveText("READY");
  await expect(page.locator("#overlay")).toBeVisible();
  await expect(page.locator("#overlay-title")).toHaveText("READY?");
  await expect(page.locator(".score-row")).toHaveCount(1);
  await expect(page.locator(".score-row.is-you .score")).toHaveText("0");
  await expect(page.locator("#pause-button")).toBeDisabled();
  // The Start button has the focus, so New arena cannot be clicked again from the keyboard.
  const start = page.getByRole("button", { name: "START", exact: true });
  await expect(start).toBeFocused();

  // Nothing moves before Start.
  const before = await playerX(page);
  await page.keyboard.down("ArrowUp");
  await page.waitForTimeout(200);
  expect(await playerX(page)).toBe(before);
  await page.keyboard.up("ArrowUp");

  await start.click();
  await expect(page.locator("#match-status")).toHaveText("IN PROGRESS");
  await expect(page.locator("#overlay")).toBeHidden();
  await expect(page.getByRole("group", { name: "Tank combat arena" })).toBeFocused();
  await page.keyboard.down("Space");
  await expect.poll(() => beamDraws(page)).toBeGreaterThan(0);
  await page.keyboard.up("Space");
  await expect(page.locator(".arena-frame")).toHaveAttribute("data-arena", "2");
});

test("Start can be pressed with the keyboard, and resuming with the pause button gives Space back to the game", async ({ page }) => {
  await prepareSoloGame(page);
  await page.getByRole("button", { name: "NEW ARENA" }).click();
  await expect(page.locator("#match-status")).toHaveText("READY");
  await page.keyboard.press("Space");
  await expect(page.locator("#match-status")).toHaveText("IN PROGRESS");
  await expect(page.getByRole("group", { name: "Tank combat arena" })).toBeFocused();

  const pause = page.locator("#pause-button");
  await pause.click();
  await expect(page.locator("#match-status")).toHaveText("PAUSED");
  await pause.click();
  await expect(page.locator("#match-status")).toHaveText("IN PROGRESS");
  await expect(page.getByRole("group", { name: "Tank combat arena" })).toBeFocused();
  // Space fires (once the start protection is over) instead of clicking the pause button.
  await page.keyboard.down("Space");
  await expect.poll(() => beamDraws(page)).toBeGreaterThan(0);
  await page.keyboard.up("Space");
  await expect(page.locator("#match-status")).toHaveText("IN PROGRESS");
});
