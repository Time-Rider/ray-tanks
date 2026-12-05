import { test, expect, type Page } from "@playwright/test";
import { chooseOnSlider } from "./ui-helpers.ts";

async function startMatch(page: Page): Promise<void> {
  await page.goto("/");
  await expect(page.locator("#match-status")).toHaveText("READY");
  await page.getByRole("button", { name: "START", exact: true }).click();
  await expect(page.locator("#match-status")).toHaveText("IN PROGRESS");
}

/** The arena canvas's box on the screen, with the window's size. */
async function arenaBox(page: Page): Promise<{ x: number; y: number; width: number; height: number; windowWidth: number; windowHeight: number }> {
  return page.locator("#game").evaluate((canvas) => {
    const box = canvas.getBoundingClientRect();
    return { x: box.x, y: box.y, width: box.width, height: box.height, windowWidth: innerWidth, windowHeight: innerHeight };
  });
}

/** The arena is as large as fits on the screen below the arena's top bar: it fills the width or the height. */
async function expectArenaToFillTheScreen(page: Page): Promise<void> {
  const bar = await page.locator(".arena-top").evaluate((element) => element.getBoundingClientRect().bottom);
  const box = await arenaBox(page);
  expect(box.x).toBeGreaterThanOrEqual(-0.5);
  expect(box.y).toBeGreaterThanOrEqual(bar - 0.5);
  expect(box.x + box.width).toBeLessThanOrEqual(box.windowWidth + 0.5);
  expect(box.y + box.height).toBeLessThanOrEqual(box.windowHeight + 0.5);
  const fillsWidth = Math.abs(box.width - box.windowWidth) <= 1;
  const fillsHeight = Math.abs(box.height - (box.windowHeight - bar)) <= 1;
  expect(fillsWidth || fillsHeight, JSON.stringify(box)).toBe(true);
  // The arena keeps its shape.
  expect(box.width / box.height).toBeCloseTo(1200 / 720, 2);
}

test("Full screen shows the arena on the whole screen, and the match goes on", async ({ page }) => {
  await startMatch(page);
  const before = await arenaBox(page);
  const button = page.locator("#fullscreen-button");
  await expect(button).toHaveAccessibleName("Full screen");
  await button.click();

  await expect.poll(() => page.evaluate(() => document.fullscreenElement?.className ?? "")).toContain("arena-frame");
  await expect(button).toHaveAccessibleName("Exit full screen");
  await expectArenaToFillTheScreen(page);
  // Pressing the button neither paused the match nor kept the keyboard from the arena.
  await expect(page.locator("#match-status")).toHaveText("IN PROGRESS");
  await expect(page.getByRole("group", { name: "Tank combat arena" })).toBeFocused();
  // The canvas is drawn at its new size.
  const size = await page.locator("#game").evaluate((canvas: HTMLCanvasElement) => [canvas.width, canvas.clientWidth]);
  expect(size[0]).toBe(Math.round(size[1] * await page.evaluate(() => devicePixelRatio)));

  await button.click();
  await expect.poll(() => page.evaluate(() => document.fullscreenElement)).toBeNull();
  await expect(button).toHaveAccessibleName("Full screen");
  await expect(page.locator("#match-status")).toHaveText("IN PROGRESS");
  expect(await arenaBox(page)).toEqual(before);
});

test("when the browser ends full screen itself, the button and layout follow", async ({ page }) => {
  await startMatch(page);
  await page.locator("#fullscreen-button").click();
  await expect(page.locator(".arena-frame")).toHaveClass(/is-fullscreen/);
  await page.evaluate(() => document.exitFullscreen());
  await expect(page.locator(".arena-frame")).not.toHaveClass(/is-fullscreen/);
  await expect(page.locator("#fullscreen-button")).toHaveAccessibleName("Full screen");
});

test("a paused match stays paused in full screen, with Resume ready", async ({ page }) => {
  await startMatch(page);
  await page.keyboard.press("p");
  await expect(page.locator("#match-status")).toHaveText("PAUSED");
  await page.locator("#fullscreen-button").click();
  await expect(page.locator(".arena-frame")).toHaveClass(/is-fullscreen/);
  await expect(page.locator("#match-status")).toHaveText("PAUSED");
  await expect(page.getByRole("button", { name: "RESUME", exact: true })).toBeFocused();
  await expect(page.locator("#overlay")).toBeVisible();
});

test.describe("without the browser's full screen, as on iPhones", () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(Document.prototype, "fullscreenEnabled", { get: () => false });
    });
  });

  test("Full screen makes the arena fill the window, the page stays still, and Esc ends it", async ({ page }) => {
    await startMatch(page);
    await page.locator("#fullscreen-button").click();
    await expect(page.locator(".arena-frame")).toHaveClass(/is-fullscreen/);
    expect(await page.evaluate(() => document.fullscreenElement)).toBeNull();
    await expectArenaToFillTheScreen(page);
    await expect(page.locator("#match-status")).toHaveText("IN PROGRESS");
    await expect(page.getByRole("group", { name: "Tank combat arena" })).toBeFocused();

    // The page behind the arena does not scroll.
    await page.mouse.wheel(0, 600);
    await page.waitForTimeout(100);
    expect(await page.evaluate(() => scrollY)).toBe(0);

    await page.keyboard.press("Escape");
    await expect(page.locator(".arena-frame")).not.toHaveClass(/is-fullscreen/);
    await expect(page.locator("#fullscreen-button")).toHaveAccessibleName("Full screen");
    await expect(page.locator("#match-status")).toHaveText("IN PROGRESS");
    await expect(page.getByRole("group", { name: "Tank combat arena" })).toBeFocused();
    await page.mouse.wheel(0, 600);
    await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(0);
  });
});

test("the arena's bar: icon buttons with hints, F for full screen, and the narrow leaderboard in full screen", async ({ page }) => {
  await startMatch(page);
  const scores = page.getByRole("list", { name: "Scores" });
  const pause = page.getByRole("button", { name: "Pause" });
  const full = page.locator("#fullscreen-button");
  const hint = page.getByRole("tooltip");
  // A match without a time limit has no timer.
  await expect(page.locator("#timer-box")).toBeHidden();
  // Outside full screen the leaderboard beside the arena shows the scores.
  await expect(scores).toBeHidden();
  await pause.hover();
  await expect(hint).toHaveText("Pause (P)");
  await full.hover();
  await expect(hint).toHaveText("Full screen (F)");

  await page.keyboard.press("f");
  await expect(page.locator(".arena-frame")).toHaveClass(/is-fullscreen/);
  await expect(full).toHaveAccessibleName("Exit full screen");
  await expect(scores).toBeVisible();
  // The player and three bots, best first; with no scores yet, the player leads.
  await expect(scores.getByRole("listitem")).toHaveCount(4);
  await expect(scores.getByRole("listitem").first()).toHaveAccessibleName("1. You: 0");
  // The narrow leaderboard sits beside the arena, not over it.
  const column = await scores.boundingBox();
  const arena = await page.locator("#game").boundingBox();
  expect((column?.x ?? 0)).toBeGreaterThanOrEqual((arena?.x ?? 0) + (arena?.width ?? 0));

  await pause.click();
  await expect(page.locator("#match-status")).toHaveText("PAUSED");
  await expect(page.getByRole("button", { name: "Resume", exact: true })).toHaveAttribute("data-hint", "Resume (P)");
  await expect(page.getByRole("button", { name: "RESUME", exact: true })).toBeFocused();
  await page.getByRole("button", { name: "Resume", exact: true }).click();
  await expect(page.locator("#match-status")).toHaveText("IN PROGRESS");
  await expect(page.getByRole("group", { name: "Tank combat arena" })).toBeFocused();

  await page.keyboard.press("f");
  await expect(page.locator(".arena-frame")).not.toHaveClass(/is-fullscreen/);
  await expect(scores).toBeHidden();
});

test("a timed match shows its time in a box on the bar, which turns amber for the last ten seconds", async ({ page }) => {
  await page.route("**/config.json", async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    json.match.durationSeconds = 12;
    await route.fulfill({ response, json });
  });
  await startMatch(page);
  const box = page.locator("#timer-box");
  await expect(box).toBeVisible();
  await expect(page.locator("#match-timer")).toHaveText(/^00:1[12]$/);
  await expect(box).not.toHaveClass(/is-ending/);
  await expect(box).toHaveClass(/is-ending/, { timeout: 5000 });
  await expect(page.locator("#match-timer")).toHaveText(/^00:(10|0\d)$/);
});

test("the leaderboard can be shown on the left, beside the arena and in full screen", async ({ page }) => {
  await startMatch(page);
  const board = page.locator(".score-panel");
  const frame = page.locator(".arena-frame");
  expect((await board.boundingBox())?.x).toBeGreaterThan((await frame.boundingBox())?.x ?? 0);

  await page.getByRole("button", { name: "Settings" }).click();
  const dialog = page.getByRole("dialog", { name: "SETTINGS" });
  await chooseOnSlider(dialog.getByLabel("Leaderboard side"), "Left");
  await dialog.getByRole("button", { name: "APPLY & RESTART" }).click();
  await expect(dialog).toBeHidden();
  expect((await board.boundingBox())?.x).toBeLessThan((await frame.boundingBox())?.x ?? 0);

  await page.getByRole("button", { name: "START", exact: true }).click();
  await page.keyboard.press("f");
  const scores = page.getByRole("list", { name: "Scores" });
  await expect(scores).toBeVisible();
  const column = await scores.boundingBox();
  const arena = await page.locator("#game").boundingBox();
  expect((column?.x ?? 0) + (column?.width ?? 0)).toBeLessThanOrEqual(arena?.x ?? 0);
});
