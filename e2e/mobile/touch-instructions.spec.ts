import { test, expect } from "@playwright/test";

test("touch screens show touch instructions instead of keys, until a keyboard is used", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("#match-status")).toHaveText("READY");
  const strip = page.locator(".controls-strip");
  await expect(strip.getByText("STEER", { exact: true })).toBeVisible();
  await expect(strip.getByText("Drag on the left")).toBeVisible();
  await expect(strip.getByText("Tap the right · 3 sec cooldown")).toBeVisible();
  await expect(strip.getByText("WASD or arrow keys")).toBeHidden();
  await expect(strip.locator("kbd").first()).toBeHidden();
  await expect(page.locator("#overlay-message")).toContainText("Drag on the left side");

  // A tablet with a keyboard: once keys are used, the keys are shown.
  await page.keyboard.press("ArrowUp");
  await expect(strip.getByText("WASD or arrow keys")).toBeVisible();
  await expect(strip.getByText("STEER", { exact: true })).toBeHidden();
  await expect(page.locator("#overlay-message")).toContainText("arrow keys or WASD");
});
