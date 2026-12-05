import { test, expect } from "@playwright/test";

test("tapping Pause pauses the match, and tapping it again resumes it", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("#match-status")).toHaveText("READY");
  await page.getByRole("button", { name: "START", exact: true }).tap();
  await expect(page.locator("#match-status")).toHaveText("IN PROGRESS");
  const pause = page.locator("#pause-button");
  await pause.tap();
  await expect(page.locator("#match-status")).toHaveText("PAUSED");
  await expect(pause).toHaveAccessibleName("Resume");
  await pause.tap();
  await expect(page.locator("#match-status")).toHaveText("IN PROGRESS");
  await expect(pause).toHaveAccessibleName("Pause");
});
