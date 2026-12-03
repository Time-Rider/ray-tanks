import { readFileSync } from "node:fs";
import { test, expect, type Page } from "@playwright/test";

const defaults = JSON.parse(readFileSync(new URL("../public/config.json", import.meta.url), "utf8"));

// Each arena draws its obstacle count from the configured range.
async function expectDefaultArenaInfo(page: Page): Promise<void> {
  const info = page.locator("#arena-info");
  await expect(info).toHaveText(/^\d+ OBSTACLES \/ 3 RICOCHETS$/);
  const count = Number((await info.textContent())?.split(" ")[0]);
  expect(count).toBeGreaterThanOrEqual(defaults.arena.obstacleMinCount);
  expect(count).toBeLessThanOrEqual(defaults.arena.obstacleMaxCount);
}

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Settings" })).toBeEnabled();
  await expect(page.locator(".score-row")).toHaveCount(4);
});

test("the game displays the Ray Tansk name", async ({ page }) => {
  await expect(page).toHaveTitle("Ray Tansk — Ricochet Arena");
  await expect(page.getByRole("link", { name: "Ray Tansk home" })).toContainText("RAY TANSK");
  await expect(page.locator(".sidebar-foot")).toContainText("RAY TANSK");
  await expect(page.locator(".page-footer")).toContainText("RAY TANSK");
});

test("defaults load and the settings screen pauses the match", async ({ page }) => {
  await expectDefaultArenaInfo(page);
  await page.getByRole("button", { name: "Settings" }).click();
  const dialog = page.getByRole("dialog", { name: "SETTINGS" });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('input[type="number"]')).toHaveCount(27);

  for (const input of await dialog.locator('input[type="number"]').all()) {
    const descriptionId = await input.getAttribute("aria-describedby");
    expect(descriptionId).toBeTruthy();
    await expect(dialog.locator(`#${descriptionId}`)).not.toBeEmpty();
  }

  await expect(dialog.getByLabel("Match duration")).toHaveAccessibleDescription(/0 for unlimited/);
  await expect(dialog.getByLabel("Minimum obstacle count")).toHaveValue(String(defaults.arena.obstacleMinCount));
  await expect(dialog.getByLabel("Maximum obstacle count")).toHaveValue(String(defaults.arena.obstacleMaxCount));
  await expect(dialog.getByLabel("Bot count")).toHaveValue("3");
  await expect(dialog.getByLabel("Shot cooldown")).toHaveValue("3");
  await expect(page.locator("#match-status")).toHaveText("PAUSED");
  await page.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();
  await expect(page.locator("#match-status")).toHaveText("IN PROGRESS");
});

test("timed matches pause, end, and restart without resetting their settings", async ({ page }) => {
  await page.getByRole("button", { name: "Settings" }).click();
  const dialog = page.getByRole("dialog", { name: "SETTINGS" });
  await dialog.getByLabel("Match duration").fill("1");
  await dialog.getByLabel("Bot count").fill("0");
  await dialog.getByRole("button", { name: "APPLY & RESTART" }).click();
  await expect(dialog).not.toBeVisible();
  await expect(page.locator("#match-status")).toHaveText("IN PROGRESS");
  await page.keyboard.press("p");
  await expect(page.locator("#match-status")).toHaveText("PAUSED");
  await page.waitForTimeout(1200);
  await expect(page.locator("#match-timer")).toHaveText("00:01");
  await page.keyboard.press("p");
  await expect(page.locator("#match-status")).toHaveText("MATCH ENDED", { timeout: 5000 });
  await expect(page.locator("#match-timer")).toHaveText("00:00");
  await expect(page.locator("#overlay-title")).toHaveText("MATCH COMPLETE");
  await expect(page.locator("#overlay-message")).toContainText("YOU wins");
  await page.keyboard.press("p");
  await expect(page.locator("#match-status")).toHaveText("MATCH ENDED");
  await page.getByRole("button", { name: "Settings" }).click();
  await dialog.getByRole("button", { name: "CANCEL" }).click();
  await expect(page.locator("#match-status")).toHaveText("MATCH ENDED");
  await page.getByRole("button", { name: "NEW ARENA" }).click();
  await expect(page.locator("#match-status")).toHaveText("IN PROGRESS");
  await expect(page.locator("#match-timer")).toHaveText("00:01");
});

test("applying settings restarts the match and keeps values in memory until reload", async ({ page }) => {
  await page.getByRole("button", { name: "Settings" }).click();
  const dialog = page.getByRole("dialog", { name: "SETTINGS" });
  await dialog.getByLabel("Bot count").fill("1");
  await dialog.getByLabel("Laser reflections").fill("1");
  await dialog.getByLabel("Shot cooldown").fill("0.5");
  await dialog.getByRole("button", { name: "APPLY & RESTART" }).click();
  await expect(dialog).not.toBeVisible();
  await expect(page.locator("#pilot-count")).toHaveText("2 PILOTS");
  await expect(page.locator(".score-row")).toHaveCount(2);
  await expect(page.locator("#arena-info")).toContainText("1 RICOCHETS");
  await expect(page.locator("#bounce-label")).toHaveText("1 time");
  await expect(page.locator("#cooldown-label")).toHaveText("0.5 sec cooldown");
  await page.getByRole("button", { name: "NEW ARENA" }).click();
  await expect(page.locator(".score-row")).toHaveCount(2);
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(dialog.getByLabel("Bot count")).toHaveValue("1");
  await page.reload();
  await expect(page.getByRole("button", { name: "Settings" })).toBeEnabled();
  await expect(page.locator(".score-row")).toHaveCount(4);
  await expect(page.locator("#cooldown-label")).toHaveText("3 sec cooldown");
});

test("cancel and restore defaults do not change the game until applied", async ({ page }) => {
  const settings = page.getByRole("button", { name: "Settings" });
  const dialog = page.getByRole("dialog", { name: "SETTINGS" });
  await settings.click();
  await dialog.getByLabel("Bot count").fill("0");
  await dialog.getByRole("button", { name: "CANCEL" }).click();
  await settings.click();
  await expect(dialog.getByLabel("Minimum obstacle count")).toHaveValue(String(defaults.arena.obstacleMinCount));
  await expect(dialog.getByLabel("Maximum obstacle count")).toHaveValue(String(defaults.arena.obstacleMaxCount));
  await expect(dialog.getByLabel("Bot count")).toHaveValue("3");
  await dialog.getByLabel("Bot count").fill("1");
  await dialog.getByRole("button", { name: "APPLY & RESTART" }).click();
  await settings.click();
  await dialog.getByRole("button", { name: "RESTORE DEFAULTS" }).click();
  await expect(dialog.getByLabel("Minimum obstacle count")).toHaveValue(String(defaults.arena.obstacleMinCount));
  await expect(dialog.getByLabel("Maximum obstacle count")).toHaveValue(String(defaults.arena.obstacleMaxCount));
  await expect(dialog.getByLabel("Bot count")).toHaveValue("3");
  await dialog.getByRole("button", { name: "CANCEL" }).click();
  await expect(page.locator(".score-row")).toHaveCount(2);
  await settings.click();
  await dialog.getByRole("button", { name: "RESTORE DEFAULTS" }).click();
  await dialog.getByRole("button", { name: "APPLY & RESTART" }).click();
  await expect(page.locator(".score-row")).toHaveCount(4);
});

test("invalid settings and impossible arenas report errors without replacing the match", async ({ page }) => {
  const arenaInfo = await page.locator("#arena-info").textContent();
  await page.getByRole("button", { name: "Settings" }).click();
  const dialog = page.getByRole("dialog", { name: "SETTINGS" });
  await dialog.getByLabel("Bot count").fill("13");
  await dialog.getByRole("button", { name: "APPLY & RESTART" }).click();
  await expect(dialog.getByRole("alert")).toContainText("bots.count");
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("Bot count").fill("3");
  await dialog.getByLabel("Arena width").fill("400");
  await dialog.getByLabel("Arena height").fill("300");
  await dialog.getByLabel("Minimum obstacle radius").fill("300");
  await dialog.getByLabel("Maximum obstacle radius").fill("300");
  await dialog.getByRole("button", { name: "APPLY & RESTART" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Could only place");
  await expect(page.locator("#pilot-count")).toHaveText("4 PILOTS");
  await dialog.getByRole("button", { name: "CANCEL" }).click();
  await expect(page.locator("#arena-info")).toHaveText(arenaInfo ?? "");
});

test("settings preserve a prior pause and keyboard input works in number fields", async ({ page }) => {
  await page.keyboard.press("p");
  await expect(page.locator("#match-status")).toHaveText("PAUSED");
  await page.getByRole("button", { name: "Settings" }).click();
  const dialog = page.getByRole("dialog", { name: "SETTINGS" });
  const bots = dialog.getByLabel("Bot count");
  await bots.focus();
  await page.keyboard.press("ArrowUp");
  await expect(bots).toHaveValue("4");
  await dialog.getByRole("button", { name: "CANCEL" }).click();
  await expect(page.locator("#match-status")).toHaveText("PAUSED");
  await page.keyboard.press("p");
  await expect(page.locator("#match-status")).toHaveText("IN PROGRESS");
});

test("a pause key immediately after closing settings is not overwritten", async ({ page }) => {
  await page.keyboard.press("p");
  await page.getByRole("button", { name: "Settings" }).click();
  const status = await page.evaluate(async () => {
    const dialog = document.querySelector<HTMLDialogElement>("#settings-dialog")!;
    const closed = new Promise<void>((resolve) => dialog.addEventListener("close", () => resolve(), { once: true }));
    dialog.querySelector<HTMLButtonElement>("#settings-cancel")!.click();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "p", bubbles: true }));
    await closed;
    return document.querySelector("#match-status")!.textContent;
  });
  expect(status).toBe("IN PROGRESS");
});

test("a queued close event does not resume a reopened settings dialog", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const dialog = document.querySelector<HTMLDialogElement>("#settings-dialog")!;
    const settings = document.querySelector<HTMLButtonElement>("#settings-button")!;
    settings.click();
    const closed = new Promise<void>((resolve) => dialog.addEventListener("close", () => resolve(), { once: true }));
    dialog.querySelector<HTMLButtonElement>("#settings-cancel")!.click();
    settings.click();
    await closed;
    return { open: dialog.open, status: document.querySelector("#match-status")!.textContent };
  });
  expect(result).toEqual({ open: true, status: "PAUSED" });
});

test("applying arena dimensions resizes the rendered canvas", async ({ page }) => {
  await page.getByRole("button", { name: "Settings" }).click();
  const dialog = page.getByRole("dialog", { name: "SETTINGS" });
  await dialog.getByLabel("Arena width").fill("800");
  await dialog.getByLabel("Arena height").fill("600");
  await dialog.getByLabel("Minimum obstacle count").fill("0");
  await dialog.getByLabel("Maximum obstacle count").fill("0");
  await dialog.getByRole("button", { name: "APPLY & RESTART" }).click();
  await expect(dialog).not.toBeVisible();
  await expect.poll(() => page.locator("canvas").evaluate((canvas: HTMLCanvasElement) =>
    canvas.width / canvas.height)).toBeCloseTo(800 / 600, 2);
});

test("tactical bots can be enabled and kept across new arenas", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const settings = page.getByRole("button", { name: "Settings" });
  const dialog = page.getByRole("dialog", { name: "SETTINGS" });
  await settings.click();
  await expect(dialog.getByLabel("Tactical bots")).toHaveValue("0");
  await dialog.getByLabel("Tactical bots").fill("1");
  await dialog.getByRole("button", { name: "APPLY & RESTART" }).click();
  await expect(dialog).not.toBeVisible();
  await page.waitForTimeout(500);
  await page.getByRole("button", { name: "NEW ARENA" }).click();
  await settings.click();
  await expect(dialog.getByLabel("Tactical bots")).toHaveValue("1");
  await expect(dialog.getByRole("alert")).toBeHidden();
  expect(errors).toEqual([]);
});

test("repeatedly generated arenas remain playable", async ({ page }) => {
  for (let index = 0; index < 3; index++) {
    await page.getByRole("button", { name: "NEW ARENA" }).click();
    await expect(page.locator("#arena-number")).toHaveText(`ARENA 0${index + 2}`);
    await expectDefaultArenaInfo(page);
    await expect(page.locator(".score-row")).toHaveCount(4);
    await expect(page.locator("#error")).toBeHidden();
  }
});

test("settings errors can be corrected without losing the current match", async ({ page }) => {
  await page.getByRole("button", { name: "Settings" }).click();
  const dialog = page.getByRole("dialog", { name: "SETTINGS" });
  const bots = dialog.getByLabel("Bot count");
  const apply = dialog.getByRole("button", { name: "APPLY & RESTART" });
  const alert = dialog.getByRole("alert");
  await bots.fill("");
  await apply.click();
  await expect(alert).toContainText("Bot count is required");
  await expect(page.locator("#arena-number")).toHaveText("ARENA 01");
  await expect(page.locator(".score-row")).toHaveCount(4);

  await bots.fill("1.5");
  await apply.click();
  await expect(alert).toContainText("bots.count");
  await bots.fill("1");
  await dialog.getByLabel("Minimum obstacle radius").fill("80");
  await dialog.getByLabel("Maximum obstacle radius").fill("40");
  await apply.click();
  await expect(alert).toContainText("minimums");
  await expect(page.locator("#arena-number")).toHaveText("ARENA 01");

  await dialog.getByRole("button", { name: "RESTORE DEFAULTS" }).click();
  await expect(alert).toBeHidden();
  await expect(bots).toHaveValue("3");
  await bots.fill("1");
  await apply.click();
  await expect(dialog).toBeHidden();
  await expect(page.locator("#arena-number")).toHaveText("ARENA 02");
  await expect(page.locator(".score-row")).toHaveCount(2);
});

test("closing settings discards edits and preserves a previous pause", async ({ page }) => {
  await page.locator("#pause-button").click();
  await expect(page.locator("#match-status")).toHaveText("PAUSED");
  await page.getByRole("button", { name: "Settings" }).click();
  const dialog = page.getByRole("dialog", { name: "SETTINGS" });
  await dialog.getByLabel("Bot count").fill("0");
  await dialog.getByRole("button", { name: "Close settings" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator("#match-status")).toHaveText("PAUSED");
  await expect(page.locator(".score-row")).toHaveCount(4);
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(dialog.getByLabel("Minimum obstacle count")).toHaveValue(String(defaults.arena.obstacleMinCount));
  await expect(dialog.getByLabel("Maximum obstacle count")).toHaveValue(String(defaults.arena.obstacleMaxCount));
  await expect(dialog.getByLabel("Bot count")).toHaveValue("3");
  await dialog.getByRole("button", { name: "CANCEL" }).click();
  await page.locator("#pause-button").click();
  await expect(page.locator("#match-status")).toHaveText("IN PROGRESS");
});
