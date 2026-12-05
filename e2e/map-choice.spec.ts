import { readFileSync } from "node:fs";
import { test, expect, type Page } from "@playwright/test";
import { chooseMap, mapPicker } from "./ui-helpers.ts";
import { setting } from "./settings-helpers.ts";

const STORAGE_KEY = "ray-tansk.maps";
const defaults = JSON.parse(readFileSync(new URL("../public/config.json", import.meta.url), "utf8"));
type Point = { x: number; y: number };

const rect = (x1: number, y1: number, x2: number, y2: number): Point[] =>
  [{ x: x1, y: y1 }, { x: x2, y: y1 }, { x: x2, y: y2 }, { x: x1, y: y2 }];

const fortress = { id: "fortress", name: "Fortress", polygons: [rect(300, 200, 500, 400), rect(700, 250, 900, 500)] };
// Editor maps have the arena's cut-corner wall: straight sides at x = 36 and 1164, y = 32 and 688.
const corridor = { id: "corridor", name: "Corridor", polygons: [rect(590, 32, 610, 330), rect(590, 390, 610, 688)] };
// Saved before maps were checked: the bars seal off the top-left corner.
const pocket = {
  id: "pocket",
  name: "Pocket",
  polygons: [rect(250, 32, 270, 200), rect(36, 200, 230, 220)]
};
// Saved before maps had cut corners: one polygon fills the top-left corner of the old rectangle.
const oldCorner = { id: "old-corner", name: "Old corner", polygons: [rect(300, 200, 500, 400), rect(0, 0, 100, 100)] };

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
    // The select the map dropdown stands for, which holds the chosen map, and the dropdown's button.
    choice: page.locator("#map-choice"),
    picker: mapPicker(page),
    error: page.locator("#map-choice-error"),
    info: page.locator("#arena-info"),
    number: page.locator(".arena-frame"),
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
  await expect(info).toHaveText(/^\d+ OBSTACLES · 3 RICOCHETS$/);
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
  await expect(restart).toHaveText("NEW ARENA");
});

test("without saved maps the selector points to the map editor", async ({ page }) => {
  await page.goto("/");
  await expect(ui(page).choice).toBeEnabled();
  expect(await options(page)).toEqual(["Generated arena", "No saved maps yet: create one in the map editor"]);
  // The open list shows the hint as an item that cannot be chosen, and a link to the editor at its foot.
  await ui(page).picker.click();
  const list = page.getByRole("listbox");
  await expect(list.getByRole("option", { name: /No saved maps yet/ })).toBeDisabled();
  await expect(page.getByRole("link", { name: "Open map editor" })).toBeVisible();
  await expect(page.locator("#arena-info")).toBeVisible();
});

test("the map dropdown works with the keyboard", async ({ page }) => {
  await seedMaps(page, [fortress, corridor]);
  await page.goto("/");
  const { choice, picker, status } = ui(page);
  await expect(status).toHaveText("READY");
  await picker.focus();
  await picker.press("ArrowDown");
  const list = page.getByRole("listbox");
  await expect(list).toBeVisible();
  await expect(list).toBeFocused();
  // The chosen item is active first; the arrows move through the list, and Esc closes it without choosing.
  await expect(list).toHaveAttribute("aria-activedescendant", await list.getByRole("option", { name: "Generated arena" }).getAttribute("id") ?? "");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Escape");
  await expect(list).toBeHidden();
  await expect(picker).toBeFocused();
  await expect(choice).toHaveValue("");

  await picker.press("Enter");
  await expect(list).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(list).toBeHidden();
  await expect(choice).toHaveValue("fortress");
  await expect(picker).toHaveAccessibleName("Map Fortress");
  await expect(page.locator("#arena-info")).toHaveText("FORTRESS · 2 OBSTACLES · 3 RICOCHETS");
  // The new map waits for Start, like any new match.
  await expect(status).toHaveText("READY");
});

test("choosing a saved map plays it, restarts keep it, and generated arenas can be chosen again", async ({ page }) => {
  await seedMaps(page, [fortress, corridor]);
  await page.goto("/");
  const { choice, picker, info, number, restart, canvas, status } = ui(page);
  await expect(choice).toBeEnabled();
  await page.getByRole("button", { name: "START", exact: true }).click();
  await page.keyboard.press("p");
  await expect(status).toHaveText("PAUSED");

  // A chosen map is a new arena, which waits for Start.
  await chooseMap(page, "Fortress");
  await expect(info).toHaveText("FORTRESS · 2 OBSTACLES · 3 RICOCHETS");
  await expect(number).toHaveAttribute("data-arena", "2");
  await expect(status).toHaveText("READY");
  await expect(page.getByRole("button", { name: "START", exact: true })).toBeFocused();
  await expect(restart).toHaveText("RESTART MAP");
  await expect(picker).not.toBeFocused();
  await expect(canvas).toHaveCSS("aspect-ratio", "1200 / 720");
  await expect(page.locator(".score-row")).toHaveCount(4);
  // The map's polygons are drawn as obstacles where they were placed in the editor.
  await expect.poll(async () => isObstacle(await pixel(page, { x: 407, y: 300 }))).toBe(true);
  await expect.poll(async () => isObstacle(await pixel(page, { x: 807, y: 380 }))).toBe(true);
  expect(isObstacle(await pixel(page, { x: 600, y: 100 }))).toBe(false);

  await restart.click();
  await expect(number).toHaveAttribute("data-arena", "3");
  await expect(info).toHaveText("FORTRESS · 2 OBSTACLES · 3 RICOCHETS");
  await expect(choice).toHaveValue("fortress");

  await chooseMap(page, "Corridor");
  await expect(info).toHaveText("CORRIDOR · 2 OBSTACLES · 3 RICOCHETS");

  await chooseMap(page, "Generated arena");
  await expectGeneratedArenaInfo(page);
  await expect(restart).toHaveText("NEW ARENA");
  await expect(number).toHaveAttribute("data-arena", "5");
});

test("after choosing a map the keyboard goes back to the game instead of the selector", async ({ page }) => {
  await seedMaps(page, [fortress]);
  await page.goto("/");
  const { choice, picker } = ui(page);
  await expect(choice).toBeEnabled();
  await picker.focus();
  await chooseMap(page, "Fortress");
  await expect(picker).not.toBeFocused();
  await page.keyboard.down("ArrowUp");
  await page.waitForTimeout(300);
  await page.keyboard.up("ArrowUp");
  await expect(choice).toHaveValue("fortress");
  await expect(ui(page).info).toHaveText("FORTRESS · 2 OBSTACLES · 3 RICOCHETS");
});

test("custom maps have the same cut-corner wall as generated arenas", async ({ page }) => {
  await seedMaps(page, [fortress]);
  await page.goto("/");
  const { choice, info } = ui(page);
  await expect(choice).toBeEnabled();
  await chooseMap(page, "Fortress");
  await expect(info).toHaveText("FORTRESS · 2 OBSTACLES · 3 RICOCHETS");
  // Beyond the cut corners and the inset wall is the plain background; the floor starts inside the wall.
  const background = [0x0a, 0x12, 0x1d, 255];

  for (const corner of [{ x: 15, y: 15 }, { x: 1185, y: 15 }, { x: 1185, y: 705 }, { x: 15, y: 705 }, { x: 600, y: 8 }]) {
    expect(await pixel(page, corner)).toEqual(background);
  }

  expect(await pixel(page, { x: 600, y: 60 })).not.toEqual(background);
});

test("a custom map is played with its own wall", async ({ page }) => {
  // With the shallowest cuts the top-left cut runs from (84, 32) to (36, 94); with the deepest, from (156, 32) to
  // (36, 158). (79, 78) lies between them, 24 units from each: floor on the first map, beyond the wall on the second.
  await page.addInitScript((key) => {
    const time = new Date(0).toISOString();
    localStorage.setItem(key, JSON.stringify({ version: 3, maps: [
      { id: "shallow", name: "Shallow", createdAt: time, updatedAt: time, polygons: [],
        cuts: [0.07, 0.87, 0.13, 0.78, 0.87, 0.07, 0.78, 0.13] },
      { id: "deep", name: "Deep", createdAt: time, updatedAt: time, polygons: [],
        cuts: [0.13, 0.87, 0.22, 0.78, 0.87, 0.13, 0.78, 0.22] }
    ] }));
  }, STORAGE_KEY);
  await page.goto("/");
  const { choice, info } = ui(page);
  await expect(choice).toBeEnabled();
  // Beyond the wall is the #0a121d background (green 0x12), perhaps tinted by the wall's glow; the floor is brighter
  // (its gradient darkens towards the wall, to green 0x1c at the least).
  const green = async () => (await pixel(page, { x: 79, y: 78 }))[1];

  // A new arena waits for Start, so no tank drives over the probed point.
  await chooseMap(page, "Shallow");
  await expect(info).toHaveText("SHALLOW · 0 OBSTACLES · 3 RICOCHETS");
  expect(await green()).toBeGreaterThanOrEqual(0x1e);

  await chooseMap(page, "Deep");
  await expect(info).toHaveText("DEEP · 0 OBSTACLES · 3 RICOCHETS");
  expect(await green()).toBeLessThan(0x1a);
});

test("when a match on a custom map ends, the player is told to restart the map", async ({ page }) => {
  await seedMaps(page, [fortress]);
  await page.goto("/");
  const { choice, restart, status } = ui(page);
  await expect(choice).toBeEnabled();
  await chooseMap(page, "Fortress");
  await page.getByRole("button", { name: "Settings" }).click();
  const dialog = page.getByRole("dialog", { name: "SETTINGS" });
  await (await setting(dialog, "Match duration")).fill("1");
  await (await setting(dialog, "Bot count")).fill("0");
  await dialog.getByRole("button", { name: "APPLY & RESTART" }).click();
  await page.getByRole("button", { name: "START", exact: true }).click();
  await expect(status).toHaveText("MATCH ENDED", { timeout: 5000 });
  await expect(page.locator("#overlay-message")).toHaveText("No one scored. Restart the map to play again.");
  await expect(restart).toHaveText("RESTART MAP");
});

test("a map with polygons outside the wall is explained and not played", async ({ page }) => {
  await seedMaps(page, [oldCorner]);
  await page.goto("/");
  const { choice, error, info } = ui(page);
  await expect(choice).toBeEnabled();
  await chooseMap(page, "Old corner");
  await expect(error).toHaveText('Map "Old corner" cannot be played: 1 polygon reaches outside the arena wall. ' +
    "Fix it in the map editor.");
  await expect(choice).toHaveValue("");
  await expectGeneratedArenaInfo(page);
});

test("a map that cannot be played is explained and the current match continues", async ({ page }) => {
  await seedMaps(page, [fortress, pocket]);
  await page.goto("/");
  const { choice, error, info, number } = ui(page);
  await expect(choice).toBeEnabled();
  await chooseMap(page, "Fortress");
  await expect(number).toHaveAttribute("data-arena", "2");

  await chooseMap(page, "Pocket");
  await expect(error).toHaveText('Map "Pocket" is not playable with the current settings. 1 area is cut off from ' +
    "the rest of the map, so tanks cannot reach every part of it. Fix it in the map editor, or use a smaller tank " +
    "radius in Settings.");
  await expect(choice).toHaveValue("fortress");
  await expect(info).toHaveText("FORTRESS · 2 OBSTACLES · 3 RICOCHETS");
  await expect(number).toHaveAttribute("data-arena", "2");
  await expect(page.locator("#error")).toBeHidden();

  await chooseMap(page, "Generated arena");
  await expect(error).toBeHidden();
});

test("settings apply to the chosen map and are rejected if the map no longer fits", async ({ page }) => {
  await seedMaps(page, [corridor]);
  await page.goto("/");
  const { choice, info } = ui(page);
  await expect(choice).toBeEnabled();
  await chooseMap(page, "Corridor");
  await page.getByRole("button", { name: "Settings" }).click();
  const dialog = page.getByRole("dialog", { name: "SETTINGS" });
  await expect(dialog).toContainText("Arena size and obstacle settings only affect generated arenas");

  await (await setting(dialog, "Bot count")).fill("1");
  await (await setting(dialog, "Minimum obstacle count")).fill("3");
  await (await setting(dialog, "Maximum obstacle count")).fill("3");
  await dialog.getByRole("button", { name: "APPLY & RESTART" }).click();
  await expect(dialog).toBeHidden();
  await expect(info).toHaveText("CORRIDOR · 2 OBSTACLES · 3 RICOCHETS");
  await expect(page.locator(".score-row")).toHaveCount(2);

  // The corridor's 60-unit opening is too narrow for 40-radius tanks.
  await page.getByRole("button", { name: "Settings" }).click();
  await (await setting(dialog, "Tank radius")).fill("40");
  await dialog.getByRole("button", { name: "APPLY & RESTART" }).click();
  await expect(page.locator("#settings-error")).toContainText('Map "Corridor" is not playable with the current settings.');
  await dialog.getByRole("button", { name: "CANCEL" }).click();
  await expect(info).toHaveText("CORRIDOR · 2 OBSTACLES · 3 RICOCHETS");
  await expect(page.locator(".score-row")).toHaveCount(2);

  await chooseMap(page, "Generated arena");
  await expect(info).toHaveText("3 OBSTACLES · 3 RICOCHETS");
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
  await chooseMap(page, "From the editor");
  await expect(ui(page).info).toHaveText("FROM THE EDITOR · 0 OBSTACLES · 3 RICOCHETS");
});

test("a map deleted elsewhere while being played stays selected and can be restarted", async ({ page, context }) => {
  await seedMaps(page, [fortress]);
  await page.goto("/");
  const { choice, info, restart } = ui(page);
  await expect(choice).toBeEnabled();
  await chooseMap(page, "Fortress");
  const editor = await context.newPage();
  editor.on("dialog", (dialog) => void dialog.accept());
  await editor.goto("/map-editor.html");
  await editor.getByRole("button", { name: "DELETE MAP" }).click();
  await expect(editor.getByRole("status")).toHaveText("DELETED");
  await expect.poll(() => options(page)).toEqual(["Generated arena", "Fortress"]);
  await expect(choice).toHaveValue("fortress");
  await restart.click();
  await expect(info).toHaveText("FORTRESS · 2 OBSTACLES · 3 RICOCHETS");
  await chooseMap(page, "Generated arena");
  await expect.poll(() => options(page)).toEqual(["Generated arena", "No saved maps yet: create one in the map editor"]);
});

test("unreadable saved maps leave generated arenas playable", async ({ page }) => {
  await page.addInitScript((key) => localStorage.setItem(key, "{broken"), STORAGE_KEY);
  await page.goto("/");
  await expect(ui(page).choice).toBeEnabled();
  expect(await options(page)).toEqual(["Generated arena", "Saved maps could not be read"]);
  await expectGeneratedArenaInfo(page);
});
