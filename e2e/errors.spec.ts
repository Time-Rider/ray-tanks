import { test, expect } from "@playwright/test";

test("a missing config reports its HTTP status and disables game controls", async ({ page }) => {
  await page.route("**/config.json", (route) => route.fulfill({
    status: 404,
    body: "not found"
  }));
  await page.goto("/");
  await expect(page.locator("#error")).toContainText("Could not load config.json (404)");
  await expect(page.getByRole("button", { name: "Settings" })).toBeDisabled();
  await expect(page.locator("#pause-button")).toBeDisabled();
  await expect(page.locator("#new-button")).toBeDisabled();
  await expect(page.locator("#match-status")).toHaveText("ERROR");
  // Without settings, nothing quotes a setting's value.
  for (const label of ["#cooldown-label", "#pilot-count", "#match-timer", ".touch-cooldown"]) {
    await expect(page.locator(label)).not.toHaveText(/\d/);
  }
});

test("invalid JSON reports a configuration error", async ({ page }) => {
  await page.route("**/config.json", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: "{invalid"
  }));
  await page.goto("/");
  await expect(page.locator("#error")).toContainText("config.json contains invalid JSON");
  await expect(page.locator("#new-button")).toBeDisabled();
});

test("valid JSON with missing configuration sections prevents startup", async ({ page }) => {
  await page.route("**/config.json", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: '{"match":{}}'
  }));
  await page.goto("/");
  await expect(page.locator("#error")).toContainText('section "arena" is missing');
  await expect(page.locator("#match-status")).toHaveText("ERROR");
  await expect(page.getByRole("button", { name: "Settings" })).toBeDisabled();
  await expect(page.locator("#pause-button")).toBeDisabled();
  await expect(page.locator("#new-button")).toBeDisabled();
});

test("a rendering failure stops the game and tells the player to reload", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
      configurable: true,
      value: () => null
    });
  });

  await page.goto("/");
  await expect(page.locator("#error")).toContainText("Your browser does not support the canvas renderer");
  await expect(page.locator("#error")).toContainText("Reload");
  await expect(page.locator("#match-status")).toHaveText("ERROR");
  await expect(page.locator("#pause-button")).toBeDisabled();
  await expect(page.locator("#new-button")).toBeDisabled();
  await expect(page.getByRole("button", { name: "Settings" })).toBeDisabled();
  await page.keyboard.press("p");
  await expect(page.locator("#match-status")).toHaveText("ERROR");
});
