import { readFileSync } from "node:fs";
import { test, expect, type Page } from "@playwright/test";

const STORAGE_KEY = "ray-tansk.maps";
const defaults = JSON.parse(readFileSync(new URL("../public/config.json", import.meta.url), "utf8"));
type Point = { x: number; y: number };

const rect = (x1: number, y1: number, x2: number, y2: number): Point[] =>
  [{ x: x1, y: y1 }, { x: x2, y: y1 }, { x: x2, y: y2 }, { x: x1, y: y2 }];

const fortress = { id: "fortress", name: "Fortress", polygons: [rect(300, 200, 500, 400), rect(700, 250, 900, 500)] };
const corridor = { id: "corridor", name: "Corridor", polygons: [rect(590, 0, 610, 330), rect(590, 390, 610, 720)] };
// Saved before maps were checked: the bars seal off the top-left corner.
const pocket = {
  id: "pocket",
  name: "Pocket",
  polygons: [rect(250, 0, 270, 200), rect(0, 200, 230, 220)]
};

async function seedMaps(page: Page, maps: { id: string; name: string; polygons: Point[][] }[]): Promise<void> {
  await page.addInitScript(({ key, maps }) => {
    if (localStorage.getItem(key) === null) {
      const time = new Date(0).toISOString();
      localStorage.setItem(key, JSON.stringify({
        version: 2,
        maps: maps.map((map) => ({ ...map, createdAt: time, updatedAt: time }))
      }));
    }
  }, { key: STORAGE_KEY, maps });
}

function ui(page: Page) {
  return {
    choice: page.getByLabel("MAP", { exact: true }),
    error: page.locator("#map-choice-error"),
    info: page.locator("#arena-info"),
    number: page.locator("#arena-number"),
    restart: page.locator("#new-button"),
    canvas: page.locator("#game"),
    status: page.locator("#match-status")
  };
}

/** Reads the game canvas at a position in arena units. */
async function pixel(page: Page, point: Point, arenaWidth = 1200): Promise<number[]> {
  return page.locator("#game").evaluate((canvas: HTMLCanvasElement, { point, arenaWidth }) => {
    const scale = canvas.width / arenaWidth;
    return [...canvas.getContext("2d")!.getImageData(Math.round(point.x * scale), Math.round(point.y * scale), 1, 1).data];
  }, { point, arenaWidth });
}

function isObstacle([red, green, blue, alpha]: number[]): boolean {
  return alpha === 255 && red - 0x26 >= 0 && red - 0x26 <= 12 && green - 0x3b >= 0 && green - 0x3b <= 12 &&
    blue - 0x47 >= 0 && blue - 0x47 <= 12;
}

async function options(page: Page): Promise<string[]> {
  return page.locator("#map-choice option").allTextContents();
}

async function expectGeneratedArenaInfo(page: Page): Promise<void> {
  const info = page.locator("#arena-info");
  await expect(info).toHaveText(/^\d+ OBSTACLES \/ 3 RICOCHETS$/);
  const count = Number((await info.textContent())?.split(" ")[0]);
  expect(count).toBeGreaterThanOrEqual(defaults.arena.obstacleMinCount);
  expect(count).toBeLessThanOrEqual(defaults.arena.obstacleMaxCount);
}

test("the map selector offers generated arenas and saved maps, starting with a generated arena", async ({ page }) => {
  await seedMaps(page, [fortress, corridor]);
  await page.goto("/");
  const { choice, info, restart } = ui(page);
  await expect(choice).toBeEnabled();
  expect(await options(page)).toEqual(["Generated arena", "Corridor", "Fortress"]);
  await expect(choice).toHaveValue("");
  await expect(page.locator("#map-choice optgroup")).toHaveAttribute("label", "Your maps");
  await expectGeneratedArenaInfo(page);
  await expect(restart).toHaveText("↻ NEW ARENA");
});

test("without saved maps the selector points to the map editor", async ({ page }) => {
  await page.goto("/");
  await expect(ui(page).choice).toBeEnabled();
  expect(await options(page)).toEqual(["Generated arena", "No saved maps yet: create one in the map editor"]);
  await expect(page.getByRole("option", { name: /No saved maps yet/ })).toBeDisabled();
});

test("choosing a saved map plays it, restarts keep it, and generated arenas can be chosen again", async ({ page }) => {
  await seedMaps(page, [fortress, corridor]);
  await page.goto("/");
  const { choice, info, number, restart, canvas, status } = ui(page);
  await expect(choice).toBeEnabled();
  await page.keyboard.press("p");
  await expect(status).toHaveText("PAUSED");

  await choice.selectOption({ label: "Fortress" });
  await expect(info).toHaveText("FORTRESS / 2 OBSTACLES / 3 RICOCHETS");
  await expect(number).toHaveText("ARENA 02");
  await expect(status).toHaveText("IN PROGRESS", { timeout: 1000 });
  await expect(restart).toHaveText("↻ RESTART MAP");
  await expect(choice).not.toBeFocused();
  await expect(canvas).toHaveCSS("aspect-ratio", "1200 / 720");
  await expect(page.locator(".score-row")).toHaveCount(4);
  // The map's polygons are drawn as obstacles where they were placed in the editor.
  await expect.poll(async () => isObstacle(await pixel(page, { x: 407, y: 300 }))).toBe(true);
  await expect.poll(async () => isObstacle(await pixel(page, { x: 807, y: 380 }))).toBe(true);
  expect(isObstacle(await pixel(page, { x: 600, y: 100 }))).toBe(false);

  await restart.click();
  await expect(number).toHaveText("ARENA 03");
  await expect(info).toHaveText("FORTRESS / 2 OBSTACLES / 3 RICOCHETS");
  await expect(choice).toHaveValue("fortress");

  await choice.selectOption({ label: "Corridor" });
  await expect(info).toHaveText("CORRIDOR / 2 OBSTACLES / 3 RICOCHETS");

  await choice.selectOption({ label: "Generated arena" });
  await expectGeneratedArenaInfo(page);
  await expect(restart).toHaveText("↻ NEW ARENA");
  await expect(number).toHaveText("ARENA 05");
});

test("after choosing a map the keyboard goes back to the game instead of the selector", async ({ page }) => {
  await seedMaps(page, [fortress]);
  await page.goto("/");
  const { choice } = ui(page);
  await expect(choice).toBeEnabled();
  // Picking with the mouse leaves the selector focused; selectOption alone would not.
  await choice.focus();
  await choice.selectOption({ label: "Fortress" });
  await expect(choice).not.toBeFocused();
  await page.keyboard.down("ArrowUp");
  await page.waitForTimeout(300);
  await page.keyboard.up("ArrowUp");
  await expect(choice).toHaveValue("fortress");
  await expect(ui(page).info).toHaveText("FORTRESS / 2 OBSTACLES / 3 RICOCHETS");
});

test("a map that cannot be played is explained and the current match continues", async ({ page }) => {
  await seedMaps(page, [fortress, pocket]);
  await page.goto("/");
  const { choice, error, info, number } = ui(page);
  await expect(choice).toBeEnabled();
  await choice.selectOption({ label: "Fortress" });
  await expect(number).toHaveText("ARENA 02");

  await choice.selectOption({ label: "Pocket" });
  await expect(error).toHaveText('Map "Pocket" is not playable with the current settings. 1 area is cut off from ' +
    "the rest of the map, so tanks cannot reach every part of it. Fix it in the map editor, or use a smaller tank " +
    "radius in Settings.");
  await expect(choice).toHaveValue("fortress");
  await expect(info).toHaveText("FORTRESS / 2 OBSTACLES / 3 RICOCHETS");
  await expect(number).toHaveText("ARENA 02");
  await expect(page.locator("#error")).toBeHidden();

  await choice.selectOption({ label: "Generated arena" });
  await expect(error).toBeHidden();
});

test("settings apply to the chosen map and are rejected if the map no longer fits", async ({ page }) => {
  await seedMaps(page, [corridor]);
  await page.goto("/");
  const { choice, info } = ui(page);
  await expect(choice).toBeEnabled();
  await choice.selectOption({ label: "Corridor" });
  await page.getByRole("button", { name: "Settings" }).click();
  const dialog = page.getByRole("dialog", { name: "SETTINGS" });
  await expect(dialog).toContainText("Arena size and obstacle settings only affect generated arenas");

  await dialog.getByLabel("Bot count").fill("1");
  await dialog.getByLabel("Minimum obstacle count").fill("3");
  await dialog.getByLabel("Maximum obstacle count").fill("3");
  await dialog.getByRole("button", { name: "APPLY & RESTART" }).click();
  await expect(dialog).toBeHidden();
  await expect(info).toHaveText("CORRIDOR / 2 OBSTACLES / 3 RICOCHETS");
  await expect(page.locator(".score-row")).toHaveCount(2);

  // The corridor's 60-unit opening is too narrow for 40-radius tanks.
  await page.getByRole("button", { name: "Settings" }).click();
  await dialog.getByLabel("Tank radius").fill("40");
  await dialog.getByRole("button", { name: "APPLY & RESTART" }).click();
  await expect(page.locator("#settings-error")).toContainText('Map "Corridor" is not playable with the current settings.');
  await dialog.getByRole("button", { name: "CANCEL" }).click();
  await expect(info).toHaveText("CORRIDOR / 2 OBSTACLES / 3 RICOCHETS");
  await expect(page.locator(".score-row")).toHaveCount(2);

  await choice.selectOption({ label: "Generated arena" });
  await expect(info).toHaveText("3 OBSTACLES / 3 RICOCHETS");
  await expect(page.locator(".score-row")).toHaveCount(2);
});

test("maps saved in the editor in another tab appear without reloading", async ({ page, context }) => {
  await page.goto("/");
  await expect(ui(page).choice).toBeEnabled();
  const editor = await context.newPage();
  await editor.goto("/map-editor.html");
  await editor.getByLabel("Map name").fill("From the editor");
  await editor.getByRole("button", { name: "SAVE MAP" }).click();
  await expect(editor.getByRole("status")).toHaveText("SAVED");
  await expect.poll(() => options(page)).toEqual(["Generated arena", "From the editor"]);
  await ui(page).choice.selectOption({ label: "From the editor" });
  await expect(ui(page).info).toHaveText("FROM THE EDITOR / 0 OBSTACLES / 3 RICOCHETS");
});

test("a map deleted elsewhere while being played stays selected and can be restarted", async ({ page, context }) => {
  await seedMaps(page, [fortress]);
  await page.goto("/");
  const { choice, info, restart } = ui(page);
  await expect(choice).toBeEnabled();
  await choice.selectOption({ label: "Fortress" });
  const editor = await context.newPage();
  editor.on("dialog", (dialog) => void dialog.accept());
  await editor.goto("/map-editor.html");
  await editor.getByRole("button", { name: "DELETE MAP" }).click();
  await expect(editor.getByRole("status")).toHaveText("DELETED");
  await expect.poll(() => options(page)).toEqual(["Generated arena", "Fortress"]);
  await expect(choice).toHaveValue("fortress");
  await restart.click();
  await expect(info).toHaveText("FORTRESS / 2 OBSTACLES / 3 RICOCHETS");
  await choice.selectOption({ label: "Generated arena" });
  await expect.poll(() => options(page)).toEqual(["Generated arena", "No saved maps yet: create one in the map editor"]);
});

test("unreadable saved maps leave generated arenas playable", async ({ page }) => {
  await page.addInitScript((key) => localStorage.setItem(key, "{broken"), STORAGE_KEY);
  await page.goto("/");
  await expect(ui(page).choice).toBeEnabled();
  expect(await options(page)).toEqual(["Generated arena", "Saved maps could not be read"]);
  await expectGeneratedArenaInfo(page);
});
