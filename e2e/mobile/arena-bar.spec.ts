import { test, expect, type Locator, type Page } from "@playwright/test";
import { modeButton } from "../ui-helpers.ts";

// A long press is a touch held in place, sent through Chromium's DevTools protocol.
test.skip(({ browserName }) => browserName !== "chromium", "Long presses are sent with Chromium's DevTools protocol.");

async function longPress(page: Page, target: Locator): Promise<void> {
  const box = await target.boundingBox();
  expect(box).toBeTruthy();
  const point = { x: (box?.x ?? 0) + (box?.width ?? 0) / 2, y: (box?.y ?? 0) + (box?.height ?? 0) / 2, id: 1 };
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
  await page.waitForTimeout(800);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [point] });
}

test("the arena's bar fits the screen; a long press on a button shows its hint without pressing it", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("#match-status")).toHaveText("READY");

  // Every button on the bar is on the screen, whatever its width.
  const frame = await page.locator(".arena-frame").boundingBox();
  for (const button of await page.locator(".arena-top button").all()) {
    const box = await button.boundingBox();
    expect(box?.x ?? -1).toBeGreaterThanOrEqual(frame?.x ?? 0);
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual((frame?.x ?? 0) + (frame?.width ?? 0) + 0.5);
  }

  const fog = modeButton(page, "fog-of-war");
  const hint = page.getByRole("tooltip");
  await longPress(page, fog);
  await expect(hint).toBeVisible();
  await expect(hint).toContainText("Fog of War");
  await expect(fog).toHaveAttribute("aria-pressed", "false");

  // Touching anything else puts the hint away; a tap chooses the mode.
  await page.locator(".controls-strip").tap();
  await expect(hint).toBeHidden();
  await fog.tap();
  await expect(fog).toHaveAttribute("aria-pressed", "true");
});
