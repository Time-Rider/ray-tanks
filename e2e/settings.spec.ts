import { readFileSync } from "node:fs";
import { test, expect, type Page } from "@playwright/test";
import { setting } from "./settings-helpers.ts";
import { chooseOnSlider } from "./ui-helpers.ts";

const defaults = JSON.parse(readFileSync(new URL("../public/config.json", import.meta.url), "utf8"));

// Each arena draws its obstacle count from the configured range.
async function expectDefaultArenaInfo(page: Page): Promise<void> {
  const info = page.locator("#arena-info");
  await expect(info).toHaveText(/^\d+ OBSTACLES · 3 RICOCHETS$/);
  const count = Number((await info.textContent())?.split(" ")[0]);
  expect(count).toBeGreaterThanOrEqual(defaults.arena.obstacleMinCount);
  expect(count).toBeLessThanOrEqual(defaults.arena.obstacleMaxCount);
}

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Settings" })).toBeEnabled();
  await expect(page.locator(".score-row")).toHaveCount(4);
  await page.getByRole("button", { name: "START", exact: true }).click();
  await expect(page.locator("#match-status")).toHaveText("IN PROGRESS");
});

test("the game displays the Ray Tansk name", async ({ page }) => {
  await expect(page).toHaveTitle("Ray Tansk — Ricochet Arena");
  await expect(page.getByRole("link", { name: "Ray Tansk home" })).toContainText("RAY TANSK");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Ray Tansk");
});

test("defaults load and the settings screen pauses the match", async ({ page }) => {
  await expectDefaultArenaInfo(page);
  await page.getByRole("button", { name: "Settings" }).click();
  const dialog = page.getByRole("dialog", { name: "SETTINGS" });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('input[type="number"]')).toHaveCount(39);

  for (const input of await dialog.locator('input[type="number"], .settings-slider-choice input, input[type="checkbox"]').all()) {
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
  await (await setting(dialog, "Match duration")).fill("1");
  await (await setting(dialog, "Bot count")).fill("0");
  await dialog.getByRole("button", { name: "APPLY & RESTART" }).click();
  await expect(dialog).not.toBeVisible();
  await expect(page.locator("#match-status")).toHaveText("READY");
  await page.getByRole("button", { name: "START", exact: true }).click();
  await expect(page.locator("#match-status")).toHaveText("IN PROGRESS");
  await page.keyboard.press("p");
  await expect(page.locator("#match-status")).toHaveText("PAUSED");
  await page.waitForTimeout(1200);
  await expect(page.locator("#match-timer")).toHaveText("00:01");
  await page.keyboard.press("p");
  await expect(page.locator("#match-status")).toHaveText("MATCH ENDED", { timeout: 5000 });
  await expect(page.locator("#match-timer")).toHaveText("00:00");
  await expect(page.locator("#overlay-title")).toHaveText("MATCH COMPLETE");
  await expect(page.locator("#overlay-message")).toHaveText("No one scored. Start a new arena to play again.");
  // The overlay offers the next match, as the page's button does.
  await expect(page.locator("#overlay-button")).toHaveText("NEW ARENA");
  await page.keyboard.press("p");
  await expect(page.locator("#match-status")).toHaveText("MATCH ENDED");
  await page.getByRole("button", { name: "Settings" }).click();
  await dialog.getByRole("button", { name: "CANCEL" }).click();
  await expect(page.locator("#match-status")).toHaveText("MATCH ENDED");
  await page.locator("#new-button").click();
  await expect(page.locator("#match-status")).toHaveText("READY");
  await page.getByRole("button", { name: "START", exact: true }).click();
  await expect(page.locator("#match-status")).toHaveText("IN PROGRESS");
  await expect(page.locator("#match-timer")).toHaveText("00:01");
});

test("applying settings restarts the match and keeps values in memory until reload", async ({ page }) => {
  await page.getByRole("button", { name: "Settings" }).click();
  const dialog = page.getByRole("dialog", { name: "SETTINGS" });
  await (await setting(dialog, "Bot count")).fill("1");
  await (await setting(dialog, "Laser reflections")).fill("1");
  await (await setting(dialog, "Shot cooldown")).fill("0.5");
  await dialog.getByRole("button", { name: "APPLY & RESTART" }).click();
  await expect(dialog).not.toBeVisible();
  await expect(page.locator("#pilot-count")).toHaveText("2 PILOTS");
  await expect(page.locator(".score-row")).toHaveCount(2);
  await expect(page.locator("#arena-info")).toHaveText(/ · 1 RICOCHET$/);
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

test("labels that quote settings follow the applied values, with the right wording for one and none", async ({ page }) => {
  const dialog = page.getByRole("dialog", { name: "SETTINGS" });
  const apply = async (values: Record<string, string>) => {
    await page.getByRole("button", { name: "Settings" }).click();

    for (const [label, value] of Object.entries(values)) {
      await (await setting(dialog, label)).fill(value);
    }

    await dialog.getByRole("button", { name: "APPLY & RESTART" }).click();
    await expect(dialog).toBeHidden();
  };

  // The defaults, from config.json.
  await expect(page.locator("#cooldown-label")).toHaveText(`${defaults.laser.cooldownSeconds} sec cooldown`);
  await expect(page.locator(".touch-cooldown")).toHaveText(`${defaults.laser.cooldownSeconds} sec cooldown`);
  await expect(page.locator("#arena-info")).toHaveText(new RegExp(` · ${defaults.laser.maxBounces} RICOCHETS$`));
  await expect(page.locator("#pilot-count")).toHaveText(`${defaults.bots.count + 1} PILOTS`);
  await expect(page.locator("#match-timer")).toHaveText("UNLIMITED");

  await apply({ "Shot cooldown": "1.5", "Laser reflections": "1", "Bot count": "0", "Match duration": "90" });
  await expect(page.locator("#cooldown-label")).toHaveText("1.5 sec cooldown");
  await expect(page.locator(".touch-cooldown")).toHaveText("1.5 sec cooldown");
  await expect(page.locator("#arena-info")).toHaveText(/ · 1 RICOCHET$/);
  await expect(page.locator("#pilot-count")).toHaveText("1 PILOT");
  await expect(page.locator("#match-timer")).toHaveText("01:30");

  await apply({ "Laser reflections": "2" });
  await expect(page.locator("#arena-info")).toHaveText(/ · 2 RICOCHETS$/);
});

test("cancel and restore defaults do not change the game until applied", async ({ page }) => {
  const settings = page.getByRole("button", { name: "Settings" });
  const dialog = page.getByRole("dialog", { name: "SETTINGS" });
  await settings.click();
  await (await setting(dialog, "Bot count")).fill("0");
  await dialog.getByRole("button", { name: "CANCEL" }).click();
  await settings.click();
  await expect(dialog.getByLabel("Minimum obstacle count")).toHaveValue(String(defaults.arena.obstacleMinCount));
  await expect(dialog.getByLabel("Maximum obstacle count")).toHaveValue(String(defaults.arena.obstacleMaxCount));
  await expect(dialog.getByLabel("Bot count")).toHaveValue("3");
  await (await setting(dialog, "Bot count")).fill("1");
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
  await (await setting(dialog, "Bot count")).fill("13");
  await dialog.getByRole("button", { name: "APPLY & RESTART" }).click();
  await expect(dialog.getByRole("alert")).toContainText("bots.count");
  await expect(dialog).toBeVisible();
  await (await setting(dialog, "Bot count")).fill("3");
  await (await setting(dialog, "Arena width")).fill("400");
  await (await setting(dialog, "Arena height")).fill("300");
  await (await setting(dialog, "Minimum obstacle radius")).fill("300");
  await (await setting(dialog, "Maximum obstacle radius")).fill("300");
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
  const bots = await setting(dialog, "Bot count");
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
  await (await setting(dialog, "Arena width")).fill("800");
  await (await setting(dialog, "Arena height")).fill("600");
  await (await setting(dialog, "Minimum obstacle count")).fill("0");
  await (await setting(dialog, "Maximum obstacle count")).fill("0");
  await dialog.getByRole("button", { name: "APPLY & RESTART" }).click();
  await expect(dialog).not.toBeVisible();
  await expect.poll(() => page.locator("canvas").evaluate((canvas: HTMLCanvasElement) =>
    canvas.width / canvas.height)).toBeCloseTo(800 / 600, 2);
});

test("bot algorithm, level, personality, and adaptive difficulty can be chosen and kept across new arenas", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const settings = page.getByRole("button", { name: "Settings" });
  const dialog = page.getByRole("dialog", { name: "SETTINGS" });
  await settings.click();
  // The algorithm is a slider with a stop for each, named under it, and the chosen one named in its box.
  const algorithm = await setting(dialog, "Algorithm");
  const algorithmField = dialog.locator(".settings-field").filter({ has: page.getByRole("slider", { name: "Algorithm", exact: true }) });
  await expect(algorithm).toHaveAttribute("aria-valuetext", "Utility AI");
  await expect(algorithmField.locator(".settings-scale span")).toHaveText(["Utility AI", "Random", "Pursuit"]);
  await expect(algorithmField.locator(".settings-choice-value")).toHaveText("Utility AI");
  await expect(dialog.getByLabel("Bot level")).toHaveValue(String(defaults.bots.level));
  // Adaptive difficulty is an Off/On slider, on by default.
  const adaptive = dialog.getByLabel("Adaptive difficulty");
  await expect(adaptive).toHaveAttribute("type", "range");
  await expect(adaptive).toHaveAttribute("aria-valuetext", "On");
  const distance = await setting(dialog, "Distance");
  await expect(distance).toBeEnabled();

  // The original algorithms have no personality, so its settings are dimmed and disabled.
  await chooseOnSlider(algorithm, "Pursuit");
  await expect(distance).toBeDisabled();
  await expect(dialog.getByLabel("Activity", { exact: true })).toBeDisabled();
  await expect(dialog.getByText("Not used by the selected algorithm.").filter({ visible: true })).toHaveCount(2);
  await chooseOnSlider(algorithm, "Utility AI");
  await expect(distance).toBeEnabled();
  await expect(dialog.getByText("Not used by the selected algorithm.").filter({ visible: true })).toHaveCount(0);

  await chooseOnSlider(algorithm, "Pursuit");
  await (await setting(dialog, "Bot level")).fill("8");
  await chooseOnSlider(await setting(dialog, "Adaptive difficulty"), "Off");
  await dialog.getByRole("button", { name: "APPLY & RESTART" }).click();
  await expect(dialog).not.toBeVisible();
  await page.waitForTimeout(500);
  await page.getByRole("button", { name: "NEW ARENA" }).click();
  await settings.click();
  await expect(algorithm).toHaveAttribute("aria-valuetext", "Pursuit");
  await expect(dialog.getByLabel("Bot level")).toHaveValue("8");
  await expect(adaptive).toHaveAttribute("aria-valuetext", "Off");
  await expect(dialog.getByRole("alert")).toBeHidden();
  expect(errors).toEqual([]);
});

test("crates have their own tab: on/off switches, a spawn interval pair, and luck", async ({ page }) => {
  await page.getByRole("button", { name: "Settings" }).click();
  const dialog = page.getByRole("dialog", { name: "SETTINGS" });
  await dialog.getByRole("tab", { name: "Crates" }).click();
  const panel = dialog.getByRole("tabpanel", { name: "Crates" });
  const fieldOf = (label: string) => panel.locator(".settings-field").filter({ has: page.getByLabel(label, { exact: true }) });
  const enabled = panel.getByRole("slider", { name: "Crates", exact: true });
  const reset = panel.getByRole("slider", { name: "Reset on death", exact: true });
  const luck = panel.getByLabel("Luck", { exact: true });
  const lifetime = panel.getByLabel("Crate lifetime", { exact: true });

  // Both switches are sliders with two named stops, and the other settings wait for crates to be on.
  await expect(panel.locator('.settings-grid input[type="checkbox"]')).toHaveCount(0);
  await expect(fieldOf("Crates").locator(".settings-scale span")).toHaveText(["Off", "On"]);
  await expect(fieldOf("Reset on death").locator(".settings-scale span")).toHaveText(["Off", "On"]);
  await expect(enabled).toHaveAttribute("aria-valuetext", defaults.crates.enabled ? "On" : "Off");
  await chooseOnSlider(enabled, "Off");
  await expect(fieldOf("Crates").locator(".settings-choice-value")).toHaveText("Off");
  await expect(lifetime).toBeDisabled();
  await expect(reset).toBeDisabled();
  await expect(panel.getByText("Crates are off.").filter({ visible: true })).toHaveCount(8);

  await chooseOnSlider(enabled, "On");
  await expect(lifetime).toBeEnabled();
  await expect(panel.getByText("Crates are off.").filter({ visible: true })).toHaveCount(0);
  await expect(panel.getByRole("group", { name: "Spawn interval" }).getByRole("spinbutton")).toHaveCount(2);
  await expect(luck).toHaveValue("50");
  await expect(fieldOf("Luck").locator(".settings-scale span")).toHaveText(["Cursed", "Blessed"]);
  await luck.fill("70");
  await expect(fieldOf("Luck").locator('input[type="range"]')).toHaveValue("70");
  await panel.getByLabel("Maximum spawn interval").fill("40");
  await panel.getByLabel("Lasting shots").fill("5");
  await chooseOnSlider(reset, "Off");
  await dialog.getByRole("button", { name: "APPLY & RESTART" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator("#error")).toBeHidden();

  await page.getByRole("button", { name: "Settings" }).click();
  await expect(enabled).toHaveAttribute("aria-valuetext", "On");
  await expect(reset).toHaveAttribute("aria-valuetext", "Off");
  await expect(luck).toHaveValue("70");
  await expect(panel.getByLabel("Maximum spawn interval")).toHaveValue("40");
  await expect(panel.getByLabel("Lasting shots")).toHaveValue("5");
});

test("the crate list turns kinds of crate on and off, in place of the tab's settings", async ({ page }) => {
  await page.getByRole("button", { name: "Settings" }).click();
  const dialog = page.getByRole("dialog", { name: "SETTINGS" });
  await dialog.getByRole("tab", { name: "Crates" }).click();
  const panel = dialog.getByRole("tabpanel", { name: "Crates" });
  const height = (await dialog.boundingBox())?.height;
  await panel.getByRole("button", { name: "CHOOSE CRATES ›" }).click();
  const view = panel.getByRole("group", { name: "Crate types" });
  await expect(view).toBeVisible();
  await expect(panel.getByLabel("Crate lifetime")).toBeHidden();
  const firecracker = view.getByRole("switch", { name: "Firecracker" });
  await expect(view.getByRole("switch").first()).toBeFocused();
  await expect(firecracker).toBeChecked();
  await expect(firecracker).toHaveAccessibleDescription(/explodes/);
  await expect(view.locator(".crate-row")).toHaveCount(await view.getByRole("switch").count());
  // Every crate has a row of the same height, and the good and bad columns line up.
  const boxes = async (group: string) => view.locator(`.crate-group.${group} .crate-row`).evaluateAll((rows) =>
    rows.map((row) => { const box = row.getBoundingClientRect(); return { top: Math.round(box.top), height: Math.round(box.height) }; }));
  const good = await boxes("is-good");
  const bad = await boxes("is-bad");
  expect(new Set([...good, ...bad].map((row) => row.height)).size).toBe(1);
  expect(bad.map((row) => row.top)).toEqual(good.slice(0, bad.length).map((row) => row.top));
  const total = await view.getByRole("switch").count();
  await firecracker.click();
  await expect(firecracker).not.toBeChecked();
  await expect(view.locator(".settings-choice-value")).toHaveText(`${total - 1} of ${total} on`);
  expect((await dialog.boundingBox())?.height).toBe(height);

  await view.getByRole("button", { name: "‹ BACK" }).click();
  await expect(view).toBeHidden();
  await expect(panel.getByRole("button", { name: "CHOOSE CRATES ›" })).toBeFocused();
  await dialog.getByRole("button", { name: "APPLY & RESTART" }).click();
  await expect(dialog).toBeHidden();
  await page.getByRole("button", { name: "Settings" }).click();
  await panel.getByRole("button", { name: "CHOOSE CRATES ›" }).click();
  await expect(view.getByRole("switch", { name: "Firecracker" })).not.toBeChecked();
  await expect(view.getByRole("switch", { name: "Megabeam" })).toBeChecked();
});

test("every bot algorithm plays without errors", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const dialog = page.getByRole("dialog", { name: "SETTINGS" });

  for (const name of ["Random", "Pursuit", "Utility AI"]) {
    await page.getByRole("button", { name: "Settings" }).click();
    await chooseOnSlider(await setting(dialog, "Algorithm"), name);
    await (await setting(dialog, "Bot level")).fill("10");
    await dialog.getByRole("button", { name: "APPLY & RESTART" }).click();
    await expect(dialog).toBeHidden();
    await page.waitForTimeout(1500);
    await expect(page.locator("#error")).toBeHidden();
  }

  expect(errors).toEqual([]);
});

test("repeatedly generated arenas remain playable", async ({ page }) => {
  for (let index = 0; index < 3; index++) {
    await page.getByRole("button", { name: "NEW ARENA" }).click();
    await expect(page.locator(".arena-frame")).toHaveAttribute("data-arena", String(index + 2));
    await expectDefaultArenaInfo(page);
    await expect(page.locator(".score-row")).toHaveCount(4);
    await expect(page.locator("#error")).toBeHidden();
  }
});

test("settings errors can be corrected without losing the current match", async ({ page }) => {
  await page.getByRole("button", { name: "Settings" }).click();
  const dialog = page.getByRole("dialog", { name: "SETTINGS" });
  const bots = await setting(dialog, "Bot count");
  const apply = dialog.getByRole("button", { name: "APPLY & RESTART" });
  const alert = dialog.getByRole("alert");
  await bots.fill("");
  await dialog.getByRole("tab", { name: "Gameplay" }).click();
  await apply.click();
  await expect(alert).toContainText("Bot count is required");
  // The problem is on another tab, so the dialog switches to it and focuses the field.
  await expect(dialog.getByRole("tab", { name: "Bots" })).toHaveAttribute("aria-selected", "true");
  await expect(bots).toBeFocused();
  await expect(page.locator(".arena-frame")).toHaveAttribute("data-arena", "1");
  await expect(page.locator(".score-row")).toHaveCount(4);

  await bots.fill("1.5");
  await apply.click();
  await expect(alert).toContainText("bots.count");
  await bots.fill("1");
  await (await setting(dialog, "Minimum obstacle radius")).fill("80");
  await (await setting(dialog, "Maximum obstacle radius")).fill("40");
  await dialog.getByRole("tab", { name: "Bots" }).click();
  await apply.click();
  await expect(alert).toContainText("minimums");
  await expect(dialog.getByRole("tab", { name: "Arena" })).toHaveAttribute("aria-selected", "true");
  await expect(dialog.getByLabel("Minimum obstacle radius")).toBeFocused();
  await expect(page.locator(".arena-frame")).toHaveAttribute("data-arena", "1");

  await dialog.getByRole("button", { name: "RESTORE DEFAULTS" }).click();
  await expect(alert).toBeHidden();
  await expect(bots).toHaveValue("3");
  await (await setting(dialog, "Bot count")).fill("1");
  await apply.click();
  await expect(dialog).toBeHidden();
  await expect(page.locator(".arena-frame")).toHaveAttribute("data-arena", "2");
  await expect(page.locator(".score-row")).toHaveCount(2);
});

test("closing settings discards edits and preserves a previous pause", async ({ page }) => {
  await page.locator("#pause-button").click();
  await expect(page.locator("#match-status")).toHaveText("PAUSED");
  await page.getByRole("button", { name: "Settings" }).click();
  const dialog = page.getByRole("dialog", { name: "SETTINGS" });
  await (await setting(dialog, "Bot count")).fill("0");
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

test("sliders and number boxes edit the same setting", async ({ page }) => {
  await page.getByRole("button", { name: "Settings" }).click();
  const dialog = page.getByRole("dialog", { name: "SETTINGS" });
  // A slider for each number box, and one for each choice (the steering side, the leaderboard side, the algorithm)
  // and each switch (adaptive difficulty, crates on or off, reset on death).
  const sliders = dialog.locator('input[type="range"]');
  await expect(sliders).toHaveCount(45);

  // Every number slider's thumb opens at the value shown in its number box.
  for (const field of await dialog.locator('.settings-field:has(input[type="number"])').all()) {
    const boxes = await field.locator('input[type="number"]').evaluateAll((items) =>
      items.map((item) => (item as HTMLInputElement).value));
    const thumbs = await field.locator('input[type="range"]').evaluateAll((items) =>
      items.map((item) => (item as HTMLInputElement).value).sort((a, b) => Number(a) - Number(b)));
    expect(thumbs).toEqual(boxes);
  }

  const field = (label: string) => dialog.locator(".settings-field").filter({ has: page.getByLabel(label, { exact: true }) });
  const bots = await setting(dialog, "Bot count");
  const botSlider = field("Bot count").locator('input[type="range"]');
  await expect(bots).toHaveAttribute("type", "number");
  await dialog.getByText("Bot count", { exact: true }).click();
  await expect(bots).toBeFocused();

  // Dragging the slider updates the number box.
  const box = await botSlider.boundingBox();
  expect(box).toBeTruthy();
  await page.mouse.click(box!.x + box!.width - 2, box!.y + box!.height / 2);
  await expect(bots).toHaveValue("12");
  await page.mouse.click(box!.x + 2, box!.y + box!.height / 2);
  await expect(bots).toHaveValue("0");

  // Typing moves the slider, but an unfinished entry leaves it where it was.
  await bots.fill("7");
  await expect(botSlider).toHaveValue("7");
  await bots.fill("");
  await expect(botSlider).toHaveValue("7");

  // Fractional steps produce clean numbers.
  await dialog.getByRole("tab", { name: "Laser" }).click();
  const beamSlider = field("Beam visibility").locator('input[type="range"]');
  await beamSlider.focus();
  await page.keyboard.press("ArrowRight");
  await expect(dialog.getByLabel("Beam visibility")).toHaveValue("0.31");
  const cooldown = await setting(dialog, "Shot cooldown");
  const cooldownSlider = field("Shot cooldown").locator('input[type="range"]');
  await cooldownSlider.focus();
  await page.keyboard.press("ArrowRight");
  await expect(cooldown).toHaveValue("3.05");

  // A typed value between slider steps is kept exactly; the slider shows the nearest step.
  await cooldown.fill("0.33");
  await expect(cooldownSlider).toHaveValue("0.35");
  await expect(cooldown).toHaveValue("0.33");

  await dialog.getByRole("button", { name: "RESTORE DEFAULTS" }).click();
  await expect(botSlider).toHaveValue(String(defaults.bots.count));
  await expect(cooldownSlider).toHaveValue(String(defaults.laser.cooldownSeconds));

  await (await setting(dialog, "Bot count")).fill("1");
  await (await setting(dialog, "Shot cooldown")).fill("0.33");
  await dialog.getByRole("button", { name: "APPLY & RESTART" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator(".score-row")).toHaveCount(2);
  await expect(page.locator("#cooldown-label")).toHaveText("0.33 sec cooldown");
});

test("the slider is skipped by the Tab key so each setting is one tab stop", async ({ page }) => {
  await page.getByRole("button", { name: "Settings" }).click();
  const dialog = page.getByRole("dialog", { name: "SETTINGS" });
  await (await setting(dialog, "Arena width")).focus();
  await page.keyboard.press("Tab");
  await expect(dialog.getByLabel("Arena height")).toBeFocused();
});

test("minimum/maximum pairs share a two-thumb slider and a pair of number boxes", async ({ page }) => {
  await page.getByRole("button", { name: "Settings" }).click();
  const dialog = page.getByRole("dialog", { name: "SETTINGS" });
  await dialog.getByRole("tab", { name: "Arena" }).click();

  for (const [label, low, high] of [
    ["Obstacle count", "Minimum obstacle count", "Maximum obstacle count"],
    ["Obstacle radius", "Minimum obstacle radius", "Maximum obstacle radius"],
    ["Obstacle vertices", "Minimum obstacle vertices", "Maximum obstacle vertices"]
  ]) {
    const group = dialog.getByRole("group", { name: label });
    await expect(group.locator('input[type="range"]')).toHaveCount(2);
    await expect(group.getByLabel(low)).toHaveAttribute("type", "number");
    await expect(group.getByLabel(high)).toHaveAttribute("type", "number");
    await expect(group.getByLabel(low)).toHaveAccessibleDescription(/in this range/);
  }

  const group = dialog.getByRole("group", { name: "Obstacle count" });
  const low = await setting(dialog, "Minimum obstacle count");
  const high = await setting(dialog, "Maximum obstacle count");
  const track = await group.locator(".settings-slider-track").boundingBox();
  expect(track).toBeTruthy();
  const x = (count: number) => track!.x + count / 40 * track!.width;
  const y = track!.y + track!.height / 2;
  const drag = async (from: number, to: number) => {
    await page.mouse.move(x(from), y);
    await page.mouse.down();
    await page.mouse.move(x(to), y, { steps: 6 });
    await page.mouse.up();
  };

  await drag(10, 5);
  await expect(low).toHaveValue("5");
  await expect(high).toHaveValue("20");
  await drag(20, 30);
  await expect(high).toHaveValue("30");
  // Dragging a thumb past the other swaps the ends instead of stopping.
  await drag(5, 36);
  await expect(low).toHaveValue("30");
  await expect(high).toHaveValue("36");
  // Pressing the bare track moves the nearest thumb.
  await page.mouse.click(x(15), y);
  await expect(low).toHaveValue("15");
  await expect(high).toHaveValue("36");
  // Thumbs on the same value can still be pulled apart.
  await low.fill("25");
  await high.fill("25");
  await drag(25, 10);
  await expect(low).toHaveValue("10");
  await expect(high).toHaveValue("25");
  await expect(group.locator(".settings-slider-fill")).toHaveAttribute("style", /--from: 25%; --to: 62.5%/);

  await dialog.getByRole("button", { name: "APPLY & RESTART" }).click();
  await expect(dialog).toBeHidden();
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(low).toHaveValue("10");
  await expect(high).toHaveValue("25");
});

test("settings are grouped in tabs that keep the dialog the same size", async ({ page }) => {
  await page.getByRole("button", { name: "Settings" }).click();
  const dialog = page.getByRole("dialog", { name: "SETTINGS" });
  const tabs = dialog.getByRole("tab");
  await expect(tabs).toHaveText(["Gameplay", "Modes", "Arena", "Tank", "Laser", "Crates", "Bots"]);
  await expect(dialog.getByRole("tab", { name: "Gameplay" })).toHaveAttribute("aria-selected", "true");
  // The tabs fit without a scroll bar.
  const tabList = await dialog.getByRole("tablist").evaluate((element) =>
    [getComputedStyle(element).overflowX, getComputedStyle(element).overflowY, element.scrollWidth <= element.clientWidth]);
  expect(tabList).toEqual(["visible", "visible", true]);
  await expect(dialog.getByRole("tabpanel")).toHaveCount(1);
  await expect(dialog.getByRole("tabpanel", { name: "Gameplay" })).toContainText("Match duration");
  await expect(dialog.getByLabel("Bot count")).toBeHidden();
  const height = (await dialog.boundingBox())?.height;

  // Arrow keys move between tabs, as in any tab list.
  await dialog.getByRole("tab", { name: "Gameplay" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(dialog.getByRole("tab", { name: "Modes" })).toBeFocused();
  await expect(dialog.getByLabel("Vision radius")).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect(dialog.getByRole("tab", { name: "Arena" })).toBeFocused();
  await expect(dialog.getByLabel("Arena width")).toBeVisible();
  await dialog.getByRole("tab", { name: "Crates" }).click();
  await expect(dialog.getByLabel("Crate lifetime")).toBeVisible();
  expect((await dialog.boundingBox())?.height).toBe(height);
  await page.keyboard.press("End");
  await expect(dialog.getByRole("tab", { name: "Bots" })).toHaveAttribute("aria-selected", "true");
  await expect(dialog.getByLabel("Bot count")).toBeVisible();
  await expect(dialog.getByLabel("Arena width")).toBeHidden();
  expect((await dialog.boundingBox())?.height).toBe(height);

  // The whole dialog fits in the window without scrolling.
  const fits = await dialog.evaluate((element) => element.scrollHeight <= element.clientHeight && element.getBoundingClientRect().bottom <= window.innerHeight);
  expect(fits).toBe(true);

  // It reopens on the tab that was open.
  await dialog.getByRole("button", { name: "CANCEL" }).click();
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(dialog.getByRole("tab", { name: "Bots" })).toHaveAttribute("aria-selected", "true");
});
