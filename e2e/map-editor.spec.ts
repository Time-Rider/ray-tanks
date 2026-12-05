import { readFileSync } from "node:fs";
import { test, expect, type Locator, type Page } from "@playwright/test";
import { validateConfig } from "../src/config.ts";
import { defaultSpacing } from "../src/map-playability.ts";
import { chooseFromDropdown } from "./ui-helpers.ts";

const STORAGE_KEY = "ray-tansk.maps";
const defaults = validateConfig(JSON.parse(readFileSync(new URL("../public/config.json", import.meta.url), "utf8")));

function editor(page: Page) {
  return {
    // The saved maps' dropdown, and the map chosen in the select it stands for.
    select: page.getByRole("button", { name: /^Saved maps/ }),
    chosen: page.locator("#map-select option:checked"),
    name: page.getByLabel("Map name"),
    newMap: page.getByRole("button", { name: "NEW MAP", exact: true }),
    save: page.getByRole("button", { name: "SAVE MAP" }),
    remove: page.getByRole("button", { name: "DELETE MAP" }),
    error: page.locator("#map-error"),
    status: page.getByRole("status"),
    count: page.locator("#map-count")
  };
}

// New maps get a random wall. Pinning Math.random in the editor to 0.5 gives them medium corner cuts, the wall the
// coordinates in these tests assume (top-left cut from (120, 32) to (36, 126)); tests that randomize set it themselves.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    if (location.pathname.endsWith("/map-editor.html")) {
      Math.random = () => 0.5;
    }
  });
});

async function optionLabels(page: Page): Promise<string[]> {
  return page.locator("#map-select option").allTextContents();
}

async function storedNames(page: Page): Promise<string[]> {
  return page.evaluate((key) => {
    const text = localStorage.getItem(key);
    return text ? (JSON.parse(text) as { maps: { name: string }[] }).maps.map((map) => map.name) : [];
  }, STORAGE_KEY);
}

async function createMap(page: Page, name: string): Promise<void> {
  const ui = editor(page);
  await ui.newMap.click();
  await ui.name.fill(name);
  await ui.save.click();
  await expect(ui.status).toHaveText("SAVED");
}

test("the game links to the map editor next to its controls and the editor links back", async ({ page }) => {
  await page.goto("/");
  const link = page.locator(".top-actions").getByRole("link", { name: "Map editor" });
  await expect(link).toBeVisible();
  await link.click();
  await expect(page).toHaveURL(/\/map-editor\.html$/);
  await expect(page).toHaveTitle("Map Editor — Ray Tansk");
  await expect(page.getByRole("heading", { name: "MAP EDITOR." })).toBeVisible();
  await page.getByRole("link", { name: "Back to arena" }).click();
  await expect(page).toHaveTitle("Ray Tansk — Ricochet Arena");
});

test("an empty library starts with an unsaved new map", async ({ page }) => {
  await page.goto("/map-editor.html");
  const ui = editor(page);
  await expect(ui.select).toBeEnabled();
  expect(await optionLabels(page)).toEqual(["New map (unsaved)"]);
  await expect(ui.name).toHaveValue("");
  await expect(ui.name).toHaveAttribute("maxlength", "60");
  await expect(ui.remove).toBeDisabled();
  // Save is only offered once it can succeed.
  await expect(ui.save).toBeDisabled();
  await expect(ui.save).toHaveAttribute("title", "Enter a map name to save the map.");
  await expect(ui.count).toHaveText("0 SAVED");
  await expect(ui.status).toHaveText("");
  await ui.name.fill("First");
  await expect(ui.save).toBeEnabled();
  await ui.name.fill("  ");
  await expect(ui.save).toBeDisabled();
});

test("maps are saved to local storage, listed by name, and kept after reload", async ({ page }) => {
  await page.goto("/map-editor.html");
  const ui = editor(page);
  await ui.name.fill("  Zigzag  ");
  await expect(ui.status).toHaveText("UNSAVED CHANGES");
  await ui.name.press("Enter");
  await expect(ui.status).toHaveText("SAVED");
  await expect(ui.name).toHaveValue("Zigzag");
  await createMap(page, "Canyon");
  expect(await optionLabels(page)).toEqual(["Canyon", "Zigzag"]);
  await expect(ui.chosen).toHaveText("Canyon");
  await expect(ui.remove).toBeEnabled();
  await expect(ui.count).toHaveText("2 SAVED");
  expect(await storedNames(page)).toEqual(["Canyon", "Zigzag"]);

  await page.reload();
  expect(await optionLabels(page)).toEqual(["Canyon", "Zigzag"]);
  await expect(ui.name).toHaveValue("Canyon");
  await chooseFromDropdown(page, ui.select, "Zigzag");
  await expect(ui.name).toHaveValue("Zigzag");
});

test("saving a selected map renames it instead of creating a copy", async ({ page }) => {
  await page.goto("/map-editor.html");
  const ui = editor(page);
  await createMap(page, "Alpha");
  await createMap(page, "Bravo");
  await chooseFromDropdown(page, ui.select, "Alpha");
  await ui.name.fill("Zulu");
  await ui.save.click();
  await expect(ui.status).toHaveText("SAVED");
  expect(await optionLabels(page)).toEqual(["Bravo", "Zulu"]);
  await expect(ui.chosen).toHaveText("Zulu");
  expect(await storedNames(page)).toEqual(["Bravo", "Zulu"]);
});

test("invalid names are reported and not saved", async ({ page }) => {
  await page.goto("/map-editor.html");
  const ui = editor(page);
  // An empty name cannot be saved: Save stays disabled and says why, and Enter in the name field does nothing.
  await expect(ui.save).toBeDisabled();
  await ui.name.press("Enter");
  expect(await storedNames(page)).toEqual([]);
  await ui.name.fill("Canyon");
  await expect(ui.error).toBeHidden();
  await ui.save.click();
  await expect(ui.status).toHaveText("SAVED");
  await expect(ui.save).toBeDisabled();
  await expect(ui.save).toHaveAttribute("title", "There are no changes to save.");
  await ui.newMap.click();
  await ui.name.fill("CANYON");
  await ui.save.click();
  await expect(ui.error).toHaveText('A map named "CANYON" already exists.');
  await expect(ui.status).toHaveText("UNSAVED CHANGES");
  expect(await storedNames(page)).toEqual(["Canyon"]);
});

test("deleting asks for confirmation and selects a neighbouring map", async ({ page }) => {
  await page.goto("/map-editor.html");
  const ui = editor(page);

  for (const name of ["A", "B", "C"]) {
    await createMap(page, name);
  }

  await chooseFromDropdown(page, ui.select, "B");
  page.once("dialog", (dialog) => {
    expect(dialog.message()).toBe('Delete "B"? This cannot be undone.');
    void dialog.dismiss();
  });
  await ui.remove.click();
  expect(await optionLabels(page)).toEqual(["A", "B", "C"]);

  page.once("dialog", (dialog) => void dialog.accept());
  await ui.remove.click();
  await expect(ui.status).toHaveText("DELETED");
  expect(await optionLabels(page)).toEqual(["A", "C"]);
  await expect(ui.name).toHaveValue("C");
  expect(await storedNames(page)).toEqual(["A", "C"]);

  for (const expected of [["A"], ["New map (unsaved)"]]) {
    page.once("dialog", (dialog) => void dialog.accept());
    await ui.remove.click();
    await expect.poll(() => optionLabels(page)).toEqual(expected);
  }

  await expect(ui.remove).toBeDisabled();
  await expect(ui.count).toHaveText("0 SAVED");
  expect(await storedNames(page)).toEqual([]);
});

test("switching maps with unsaved changes asks before discarding them", async ({ page }) => {
  await page.goto("/map-editor.html");
  const ui = editor(page);
  await createMap(page, "One");
  await createMap(page, "Two");
  await ui.name.fill("Two edited");

  page.once("dialog", (dialog) => void dialog.dismiss());
  await chooseFromDropdown(page, ui.select, "One");
  await expect(ui.chosen).toHaveText("Two");
  await expect(ui.name).toHaveValue("Two edited");

  page.once("dialog", (dialog) => void dialog.dismiss());
  await ui.newMap.click();
  await expect(ui.name).toHaveValue("Two edited");

  page.once("dialog", (dialog) => {
    expect(dialog.message()).toBe("Discard unsaved changes to this map?");
    void dialog.accept();
  });
  await chooseFromDropdown(page, ui.select, "One");
  await expect(ui.name).toHaveValue("One");
  await expect(ui.status).toHaveText("");
  expect(await storedNames(page)).toEqual(["One", "Two"]);
});

test("unreadable saved maps disable the editor without overwriting them", async ({ page }) => {
  await page.addInitScript((key) => localStorage.setItem(key, "{broken"), STORAGE_KEY);
  await page.goto("/map-editor.html");
  const ui = editor(page);
  await expect(ui.error).toContainText("Saved maps contain invalid JSON.");
  await expect(ui.error).toContainText("Map editing is disabled");

  for (const control of [ui.select, ui.name, ui.newMap, ui.save, ui.remove, ...Object.values(tools(page)).slice(0, 2)]) {
    await expect(control).toBeDisabled();
  }

  expect(await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY)).toBe("{broken");
});

test("leaving the editor with unsaved changes asks for confirmation", async ({ page }) => {
  await page.goto("/map-editor.html");
  const ui = editor(page);
  await ui.name.fill("Draft");
  const prompted = page.waitForEvent("dialog").then(async (dialog) => {
    expect(dialog.type()).toBe("beforeunload");
    await dialog.dismiss();
  });
  await page.getByRole("link", { name: "Back to arena" }).click();
  await prompted;
  await expect(page).toHaveURL(/\/map-editor\.html$/);
  await expect(ui.name).toHaveValue("Draft");

  await ui.save.click();
  await expect(ui.status).toHaveText("SAVED");
  await page.getByRole("link", { name: "Back to arena" }).click();
  await expect(page).toHaveTitle("Ray Tansk — Ricochet Arena");
});

type Point = { x: number; y: number };

function tools(page: Page) {
  return {
    draw: page.getByRole("button", { name: "Draw polygon", exact: true }),
    erase: page.getByRole("button", { name: "Delete polygon", exact: true }),
    area: page.getByRole("img", { name: "Map edit area" }),
    mode: page.locator("#edit-mode"),
    title: page.locator("#edit-mode-title"),
    hint: page.locator("#edit-mode-hint"),
    problem: page.locator("#edit-mode-problem"),
    count: page.locator("#polygon-count")
  };
}

/** Clicks the edit area at a position in map units (1200 x 720). */
async function clickMap(page: Page, point: Point, button: "left" | "right" = "left"): Promise<void> {
  const area = tools(page).area;
  // Mouse events only reach elements inside the viewport.
  await area.scrollIntoViewIfNeeded();
  const box = await area.boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.click(box!.x + point.x * box!.width / 1200, box!.y + point.y * box!.height / 720, { button });
}

async function drawPolygon(page: Page, points: Point[]): Promise<void> {
  for (const point of points) {
    await clickMap(page, point);
  }

  await clickMap(page, points[0], "right");
}

async function storedPolygons(page: Page): Promise<Point[][][]> {
  return page.evaluate((key) => {
    const text = localStorage.getItem(key);
    return text ? (JSON.parse(text) as { maps: { polygons: Point[][] }[] }).maps.map((map) => map.polygons) : [];
  }, STORAGE_KEY);
}

/** Reads the canvas colour at a position in map units. */
async function pixel(area: Locator, point: Point): Promise<number[]> {
  return area.evaluate((canvas: HTMLCanvasElement, { x, y }) => {
    const ctx = canvas.getContext("2d")!;
    return [...ctx.getImageData(Math.round(x * canvas.width / 1200), Math.round(y * canvas.height / 720), 1, 1).data];
  }, point);
}

/** Obstacles are opaque #263b47 with a faint diagonal texture that lightens some pixels slightly. */
function isObstacle([red, green, blue, alpha]: number[]): boolean {
  return alpha === 255 && [[red, 0x26], [green, 0x3b], [blue, 0x47]].every(([actual, base]) =>
    actual - base >= 0 && actual - base <= 12);
}

async function expectObstacle(area: Locator, point: Point): Promise<void> {
  expect(isObstacle(await pixel(area, point))).toBe(true);
}

/** Open floor (as the game draws it): opaque, not an obstacle, and not shaded red as cut off. */
async function expectFloor(area: Locator, point: Point): Promise<void> {
  const colour = await pixel(area, point);
  expect(isObstacle(colour)).toBe(false);
  const [red, green, , alpha] = colour;
  expect(alpha).toBe(255);
  expect(green).toBeGreaterThan(red);
}

function expectClose(actual: Point[], expected: Point[]): void {
  expect(actual).toHaveLength(expected.length);

  for (const [index, point] of expected.entries()) {
    expect(Math.abs(actual[index].x - point.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(actual[index].y - point.y)).toBeLessThanOrEqual(1);
  }
}

const square = [{ x: 100, y: 100 }, { x: 300, y: 100 }, { x: 300, y: 300 }, { x: 100, y: 300 }];
const triangle = [{ x: 600, y: 100 }, { x: 900, y: 100 }, { x: 750, y: 400 }];

test("the pencil and eraser toggle, change the cursor, and explain the active mode", async ({ page }) => {
  await page.goto("/map-editor.html");
  const ui = tools(page);
  await expect(ui.draw).toBeEnabled();
  await expect(ui.title).toHaveText("NO TOOL SELECTED");
  await expect(ui.hint).toHaveText("Choose the pencil to draw a polygon or the eraser to delete one.");
  await expect(ui.area).toHaveCSS("cursor", "auto");

  await ui.draw.click();
  await expect(ui.draw).toHaveAttribute("aria-pressed", "true");
  await expect(ui.erase).toHaveAttribute("aria-pressed", "false");
  await expect(ui.mode).toHaveAttribute("data-tool", "draw");
  await expect(ui.title).toHaveText("DRAW POLYGON");
  await expect(ui.hint).toHaveText("Click in the map to place the first point.");
  await expect(ui.area).toHaveCSS("cursor", /^url\(.*svg.*\) 3 21, crosshair$/);

  await ui.erase.click();
  await expect(ui.draw).toHaveAttribute("aria-pressed", "false");
  await expect(ui.erase).toHaveAttribute("aria-pressed", "true");
  await expect(ui.title).toHaveText("DELETE POLYGON");
  await expect(ui.hint).toHaveText("There are no polygons to delete. Choose the pencil to draw one.");
  await expect(ui.area).toHaveCSS("cursor", /^url\(.*svg.*\) 6 18, pointer$/);

  await ui.erase.click();
  await expect(ui.erase).toHaveAttribute("aria-pressed", "false");
  await expect(ui.title).toHaveText("NO TOOL SELECTED");
  await expect(ui.area).toHaveCSS("cursor", "auto");
});

test("clicks place connected points and right-click closes the polygon", async ({ page }) => {
  await page.goto("/map-editor.html");
  const ui = tools(page);
  const status = page.getByRole("status");
  await ui.draw.click();

  await clickMap(page, square[0]);
  await expect(ui.hint).toHaveText("1 of 3 points placed. Click to add the next point. Esc cancels.");
  await clickMap(page, square[1]);
  await expect(ui.hint).toHaveText("2 of 3 points placed. Click to add the next point. Esc cancels.");
  await clickMap(page, { x: 200, y: 500 }, "right");
  await expect(ui.problem).toHaveText("A polygon needs at least 3 points.");
  await clickMap(page, square[2]);
  await expect(ui.problem).toBeEmpty();
  await clickMap(page, square[3]);
  await expect(ui.hint).toHaveText("4 points placed. Click to add a point; click the first point or right-click to close. Esc cancels.");
  await expect(ui.count).toHaveText("0 POLYGONS");
  await expect(status).toHaveText("");

  // Where the right-click happens does not matter; it always joins the last point to the first.
  await clickMap(page, { x: 1000, y: 600 }, "right");
  await expect(ui.count).toHaveText("1 POLYGON");
  await expect(ui.hint).toHaveText("Click in the map to place the first point.");
  await expect(status).toHaveText("UNSAVED CHANGES");
  await page.mouse.move(0, 0);
  // Inside the closed polygon is drawn as an obstacle; outside is the floor.
  await expectObstacle(ui.area, { x: 200, y: 200 });
  await expectFloor(ui.area, { x: 500, y: 500 });

  await page.getByLabel("Map name").fill("Shapes");
  await page.getByRole("button", { name: "SAVE MAP" }).click();
  await expect(status).toHaveText("SAVED");
  const [[saved]] = await storedPolygons(page);
  expectClose(saved, square);

  await page.reload();
  await expect(ui.count).toHaveText("1 POLYGON");
  await expectObstacle(ui.area, { x: 200, y: 200 });
});

test("the browser context menu is suppressed only while drawing", async ({ page }) => {
  await page.goto("/map-editor.html");
  const ui = tools(page);
  await expect(ui.draw).toBeEnabled();
  const contextMenuAllowed = () => ui.area.evaluate((canvas) =>
    canvas.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })));
  expect(await contextMenuAllowed()).toBe(true);
  await ui.draw.click();
  expect(await contextMenuAllowed()).toBe(false);
  await ui.erase.click();
  expect(await contextMenuAllowed()).toBe(true);
});

test("invalid points and closings are explained and not applied", async ({ page }) => {
  await page.goto("/map-editor.html");
  const ui = tools(page);
  await ui.draw.click();

  for (const point of [{ x: 100, y: 100 }, { x: 300, y: 100 }, { x: 300, y: 300 }, { x: 200, y: 300 }]) {
    await clickMap(page, point);
  }

  await clickMap(page, { x: 200, y: 50 });
  await expect(ui.problem).toHaveText("Edges of a polygon cannot cross or touch each other.");
  await expect(ui.hint).toContainText("4 points placed");
  await clickMap(page, { x: 202, y: 302 });
  await expect(ui.problem).toHaveText("Too close to an existing point of this polygon.");
  await clickMap(page, { x: 250, y: 200 });
  await expect(ui.problem).toBeEmpty();
  await expect(ui.hint).toContainText("5 points placed");
  await page.keyboard.press("Escape");

  // Closing (700, 250) back to (400, 100) would cut through the edge (550, 400)-(700, 100).
  for (const point of [{ x: 400, y: 100 }, { x: 550, y: 400 }, { x: 700, y: 100 }, { x: 700, y: 250 }]) {
    await clickMap(page, point);
  }

  await clickMap(page, { x: 0, y: 0 }, "right");
  await expect(ui.problem).toHaveText("The closing edge would cross another edge. Add more points first.");
  await expect(ui.hint).toContainText("4 points placed");
  // Clicking the first point tries to close the polygon too, and is refused for the same reason.
  await clickMap(page, { x: 402, y: 101 });
  await expect(ui.problem).toHaveText("The closing edge would cross another edge. Add more points first.");
  await expect(ui.hint).toContainText("4 points placed");
  await expect(ui.count).toHaveText("0 POLYGONS");
});

test("clicking the first point closes the polygon, like a right-click", async ({ page }) => {
  await page.goto("/map-editor.html");
  const ui = tools(page);
  await ui.draw.click();

  for (const point of triangle) {
    await clickMap(page, point);
  }

  // Within a few pixels of the first point (the ring drawn around it) counts as clicking it.
  await clickMap(page, { x: triangle[0].x + 4, y: triangle[0].y + 3 });
  await expect(ui.problem).toBeEmpty();
  await expect(ui.count).toHaveText("1 POLYGON");
  await expect(ui.hint).toHaveText("Click in the map to place the first point.");
  await page.mouse.move(0, 0);
  await expectObstacle(ui.area, { x: 750, y: 200 });
});

test("a new polygon cannot overlap, touch, or enclose an existing one", async ({ page }) => {
  await page.goto("/map-editor.html");
  const ui = tools(page);
  await ui.draw.click();
  await drawPolygon(page, square);
  await expect(ui.count).toHaveText("1 POLYGON");

  await clickMap(page, { x: 200, y: 200 });
  await expect(ui.problem).toHaveText("Points cannot be placed inside or on another polygon.");
  await clickMap(page, { x: 300, y: 100 });
  await expect(ui.problem).toHaveText("Points cannot be placed inside or on another polygon.");
  await expect(ui.hint).toHaveText("Click in the map to place the first point.");

  await clickMap(page, { x: 50, y: 200 });
  await expect(ui.problem).toBeEmpty();
  await clickMap(page, { x: 350, y: 200 });
  await expect(ui.problem).toHaveText("The new edge would cross or touch another polygon.");

  for (const point of [{ x: 80, y: 80 }, { x: 350, y: 50 }, { x: 350, y: 350 }, { x: 50, y: 350 }]) {
    await clickMap(page, point);
  }

  await expect(ui.problem).toBeEmpty();
  await clickMap(page, { x: 0, y: 0 }, "right");
  await expect(ui.problem).toHaveText("The polygon would enclose another polygon.");
  await expect(ui.count).toHaveText("1 POLYGON");

  await page.keyboard.press("Escape");
  // Right next to the square, without touching it.
  await drawPolygon(page, [{ x: 310, y: 100 }, { x: 400, y: 100 }, { x: 400, y: 300 }, { x: 310, y: 300 }]);
  await expect(ui.problem).toBeEmpty();
  await expect(ui.count).toHaveText("2 POLYGONS");
});

test("Escape cancels the unfinished polygon", async ({ page }) => {
  await page.goto("/map-editor.html");
  const ui = tools(page);
  await ui.draw.click();
  await clickMap(page, square[0]);
  await clickMap(page, square[1]);
  await page.keyboard.press("Escape");
  await expect(ui.hint).toHaveText("Click in the map to place the first point.");
  await drawPolygon(page, triangle);
  await expect(ui.count).toHaveText("1 POLYGON");
  await expect(page.getByRole("status")).toHaveText("UNSAVED CHANGES");
});

test("clicks without a tool do nothing", async ({ page }) => {
  await page.goto("/map-editor.html");
  const ui = tools(page);
  await expect(ui.draw).toBeEnabled();

  for (const point of square) {
    await clickMap(page, point);
  }

  await clickMap(page, square[0], "right");
  await expect(ui.count).toHaveText("0 POLYGONS");
  await expect(page.getByRole("status")).toHaveText("");
});

test("the eraser deletes only the polygon that was clicked", async ({ page }) => {
  await page.goto("/map-editor.html");
  const ui = tools(page);
  await ui.draw.click();
  await drawPolygon(page, square);
  await drawPolygon(page, triangle);
  await drawPolygon(page, [{ x: 400, y: 400 }, { x: 550, y: 400 }, { x: 550, y: 550 }, { x: 400, y: 550 }]);
  await expect(ui.count).toHaveText("3 POLYGONS");
  await page.getByLabel("Map name").fill("Erase test");
  await page.getByRole("button", { name: "SAVE MAP" }).click();

  await ui.erase.click();
  await expect(ui.hint).toHaveText("Click a polygon to delete it.");
  await clickMap(page, { x: 1100, y: 650 });
  await expect(ui.problem).toHaveText("No polygon here. Click inside a polygon to delete it.");
  await expect(ui.count).toHaveText("3 POLYGONS");

  await clickMap(page, { x: 450, y: 450 });
  await expect(ui.problem).toBeEmpty();
  await expect(ui.count).toHaveText("2 POLYGONS");
  await expect(page.getByRole("status")).toHaveText("UNSAVED CHANGES");
  await clickMap(page, { x: 750, y: 200 });
  await expect(ui.count).toHaveText("1 POLYGON");
  await page.getByRole("button", { name: "SAVE MAP" }).click();
  const [polygons] = await storedPolygons(page);
  expect(polygons).toHaveLength(1);
  expectClose(polygons[0], square);
});

test("each map keeps its own polygons and unfinished drawings are protected", async ({ page }) => {
  await page.goto("/map-editor.html");
  const ui = tools(page);
  const name = page.getByLabel("Map name");
  const save = page.getByRole("button", { name: "SAVE MAP" });
  await ui.draw.click();
  await drawPolygon(page, square);
  await name.fill("One");
  await save.click();
  await page.getByRole("button", { name: "NEW MAP", exact: true }).click();
  await expect(ui.count).toHaveText("0 POLYGONS");
  await expect(ui.draw).toHaveAttribute("aria-pressed", "true");
  await drawPolygon(page, triangle);
  await name.fill("Second");
  await save.click();

  // Saving (here a rename) keeps an unfinished polygon on screen, but it is not stored until closed.
  await clickMap(page, { x: 500, y: 500 });
  await clickMap(page, { x: 600, y: 500 });
  await name.fill("Two");
  await save.click();
  await expect(page.getByRole("status")).toHaveText("SAVED");
  await expect(ui.hint).toContainText("2 of 3 points placed");
  expect((await storedPolygons(page)).map((polygons) => polygons.length)).toEqual([1, 1]);

  page.once("dialog", (dialog) => void dialog.dismiss());
  await chooseFromDropdown(page, editor(page).select, "One");
  await expect(ui.hint).toContainText("2 of 3 points placed");

  page.once("dialog", (dialog) => void dialog.accept());
  await chooseFromDropdown(page, editor(page).select, "One");
  await expect(ui.hint).toHaveText("Click in the map to place the first point.");
  await expect(ui.count).toHaveText("1 POLYGON");
  await page.mouse.move(0, 0);
  await expectObstacle(ui.area, { x: 200, y: 200 });
  await expectFloor(ui.area, { x: 750, y: 200 });

  // Erasing a saved polygon is an unsaved change that switching maps warns about.
  await ui.erase.click();
  await clickMap(page, { x: 200, y: 200 });
  let prompted = false;
  page.once("dialog", (dialog) => {
    prompted = true;
    void dialog.accept();
  });
  await chooseFromDropdown(page, editor(page).select, "Two");
  await expect(ui.count).toHaveText("1 POLYGON");
  expect(prompted).toBe(true);
  expect((await storedPolygons(page)).map((polygons) => polygons.length)).toEqual([1, 1]);
});

function playability(page: Page) {
  return {
    box: page.locator("#playability"),
    title: page.locator("#playability-title"),
    detail: page.locator("#playability-detail")
  };
}

// A corner pocket: two bars from the top and left walls (y = 32 and x = 36) nearly meet and seal off the top-left
// corner (their 20-unit gap is too narrow for a tank).
const barA = [{ x: 250, y: 32 }, { x: 270, y: 32 }, { x: 270, y: 200 }, { x: 250, y: 200 }];
const barB = [{ x: 36, y: 200 }, { x: 230, y: 200 }, { x: 230, y: 220 }, { x: 36, y: 220 }];
// Fills the pocket, leaving only slivers of 20 to 28 units (along the cut corner) where no tank fits.
const filler = [{ x: 140, y: 52 }, { x: 230, y: 52 }, { x: 230, y: 180 }, { x: 56, y: 180 }, { x: 56, y: 140 }];

test("maps are checked for cut-off areas and unplayable maps are not saved", async ({ page }) => {
  await page.goto("/map-editor.html");
  const ui = tools(page);
  const check = playability(page);
  await expect(check.title).toHaveText("PLAYABLE");
  await expect(check.box).toHaveAttribute("data-state", "playable");
  await expect(check.detail).toHaveText("Tanks can reach every open area of the map with the default tank size.");

  await ui.draw.click();
  await drawPolygon(page, barA);
  await expect(check.title).toHaveText("PLAYABLE");
  await drawPolygon(page, barB);
  await expect(check.title).toHaveText("NOT PLAYABLE");
  await expect(check.box).toHaveAttribute("data-state", "unplayable");
  const opening = Math.ceil(2 * (defaults.tank.radius + defaultSpacing(defaults.tank.radius)) / 5) * 5;
  await expect(check.detail).toHaveText("1 area is cut off from the rest of the map, so tanks cannot reach every part " +
    `of it. Cut-off areas are shaded red. Connect them with openings at least ${opening} map units wide (a grid square is ` +
    "40) or fill them with polygons. The map cannot be saved until it is playable.");
  await page.mouse.move(0, 0);
  const [red, green, , alpha] = await pixel(ui.area, { x: 120, y: 100 });
  expect(alpha).toBeGreaterThan(0);
  expect(red).toBeGreaterThan(green);
  await expectFloor(ui.area, { x: 800, y: 500 });

  await page.getByLabel("Map name").fill("Pocket");
  await expect(page.getByRole("button", { name: "SAVE MAP" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "SAVE MAP" })).toHaveAttribute("title",
    "The map is not playable yet. See the check below the map.");
  await page.getByLabel("Map name").press("Enter");
  await expect(page.getByRole("status")).toHaveText("UNSAVED CHANGES");
  expect(await storedNames(page)).toEqual([]);

  // Filling the pocket leaves no room for a tank there, so the map becomes playable and can be saved.
  await drawPolygon(page, filler);
  await expect(check.title).toHaveText("PLAYABLE");
  await page.mouse.move(0, 0);
  await expectFloor(ui.area, { x: 240, y: 100 });
  await page.getByRole("button", { name: "SAVE MAP" }).click();
  await expect(page.getByRole("status")).toHaveText("SAVED");
  await expect(page.locator("#map-error")).toBeHidden();
  expect(await storedNames(page)).toEqual(["Pocket"]);

  // Erasing the filler opens the pocket up again, which cuts it off.
  await ui.erase.click();
  await clickMap(page, { x: 120, y: 100 });
  await expect(ui.count).toHaveText("2 POLYGONS");
  await expect(check.title).toHaveText("NOT PLAYABLE");
  await expect(page.getByRole("button", { name: "SAVE MAP" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "SAVE MAP" })).toHaveAttribute("title",
    "The map is not playable yet. See the check below the map.");
  expect((await storedPolygons(page))[0]).toHaveLength(3);

  // Removing a bar reconnects the pocket.
  await clickMap(page, { x: 260, y: 100 });
  await expect(check.title).toHaveText("PLAYABLE");
  await page.getByRole("button", { name: "SAVE MAP" }).click();
  await expect(page.getByRole("status")).toHaveText("SAVED");
  expect((await storedPolygons(page))[0]).toHaveLength(1);
});

test("a previously saved unplayable map is flagged when opened", async ({ page }) => {
  await page.addInitScript(({ key, polygons }) => {
    if (!localStorage.getItem(key)) {
      const time = new Date(0).toISOString();
      localStorage.setItem(key, JSON.stringify({
        version: 2,
        maps: [{ id: "old", name: "Old pocket", createdAt: time, updatedAt: time, polygons }]
      }));
    }
  }, { key: STORAGE_KEY, polygons: [barA, barB] });
  await page.goto("/map-editor.html");
  await expect(page.getByLabel("Map name")).toHaveValue("Old pocket");
  await expect(playability(page).title).toHaveText("NOT PLAYABLE");
  await page.getByLabel("Map name").fill("Renamed pocket");
  await expect(page.getByRole("button", { name: "SAVE MAP" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "SAVE MAP" })).toHaveAttribute("title",
    "The map is not playable yet. See the check below the map.");
  expect(await storedNames(page)).toEqual(["Old pocket"]);
});

test("the map has the arena's cut-corner wall and clicks beyond it snap onto the wall", async ({ page }) => {
  await page.goto("/map-editor.html");
  const ui = tools(page);
  await expect(ui.draw).toBeEnabled();
  await page.mouse.move(0, 0);
  // The floor and wall are drawn as in the game: plain background beyond the wall and in the cut corners.
  const background = [0x0a, 0x12, 0x1d, 255];

  for (const corner of [{ x: 15, y: 15 }, { x: 1185, y: 15 }, { x: 1185, y: 705 }, { x: 15, y: 705 }, { x: 600, y: 8 }]) {
    expect(await pixel(ui.area, corner)).toEqual(background);
  }

  await expectFloor(ui.area, { x: 600, y: 60 });
  expect(await pixel(ui.area, { x: 600, y: 60 })).not.toEqual(background);

  // Clicking beyond a corner of the map (into a cut corner) and beyond a straight side places points on the wall.
  // Each triangle touches the wall at one point, so no pocket is sealed off.
  await ui.draw.click();
  await drawPolygon(page, [{ x: 10, y: 10 }, { x: 300, y: 150 }, { x: 150, y: 250 }]);
  await drawPolygon(page, [{ x: 600, y: 5 }, { x: 700, y: 150 }, { x: 500, y: 150 }]);
  await expect(ui.problem).toBeEmpty();
  await expect(ui.count).toHaveText("2 POLYGONS");
  await expect(playability(page).title).toHaveText("PLAYABLE");
  await page.getByLabel("Map name").fill("Against the wall");
  await page.getByRole("button", { name: "SAVE MAP" }).click();
  await expect(page.getByRole("status")).toHaveText("SAVED");
  const [[[corner], [top]]] = await storedPolygons(page);
  // The point on the cut from (120, 32) to (36, 126) nearest to the click at (10, 10).
  expectClose([corner], [{ x: 82, y: 75 }]);
  expect(top).toEqual({ x: 600, y: 32 });
});

async function storedMaps(page: Page): Promise<{ version: number; maps: { name: string; cuts: number[] }[] }> {
  return page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? "null"), STORAGE_KEY);
}

// With the shallowest cuts (every random number 0), the top-left cut runs from (84, 32) to (36, 94); with the deepest
// (every random number just under 1), from (156, 32) to (36, 158). (79, 78) lies between them, 24 units from each,
// so it is floor with the shallowest cuts and beyond the wall with the deepest.
const shallowCuts = [0.07, 0.87, 0.13, 0.78, 0.87, 0.07, 0.78, 0.13];
const probe = { x: 79, y: 78 };

/** Beyond the wall the canvas is the #0a121d background (green 0x12), perhaps tinted by the wall's glow; the floor
 * is brighter (its gradient darkens towards the wall, to green 0x1c at the least, and the glow brightens it). */
async function isBeyondWall(area: Locator, point: Point): Promise<boolean> {
  const [, green] = await pixel(area, point);
  expect(green < 0x1a || green >= 0x1e, `green ${green} is clearly floor or background`).toBe(true);
  return green < 0x1a;
}

test("new maps get a random wall, which can be randomized again and is saved with the map", async ({ page }) => {
  await page.goto("/map-editor.html");
  const ui = tools(page);
  const wall = page.getByRole("button", { name: "Randomize wall" });
  await expect(wall).toBeEnabled();
  await page.evaluate(() => { Math.random = () => 0.999; });
  await wall.click();
  await page.mouse.move(0, 0);
  expect(await isBeyondWall(ui.area, probe)).toBe(true);

  await page.evaluate(() => { Math.random = () => 0; });
  await wall.click();
  await page.mouse.move(0, 0);
  expect(await isBeyondWall(ui.area, probe)).toBe(false);
  await expect(ui.count).toHaveText("0 POLYGONS");
  await page.getByLabel("Map name").fill("Shallow");
  await page.getByRole("button", { name: "SAVE MAP" }).click();
  await expect(page.getByRole("status")).toHaveText("SAVED");
  const stored = await storedMaps(page);
  expect(stored.version).toBe(3);
  expect(stored.maps[0].cuts.map((cut) => Math.round(cut * 100) / 100)).toEqual(shallowCuts);

  // A new wall is an unsaved change; the saved map keeps its own wall after a reload.
  await page.evaluate(() => { Math.random = () => 0.999; });
  await wall.click();
  await expect(page.getByRole("status")).toHaveText("UNSAVED CHANGES");
  page.once("dialog", (dialog) => void dialog.accept());
  await page.reload();
  await expect(page.getByLabel("Map name")).toHaveValue("Shallow");
  await page.mouse.move(0, 0);
  expect(await isBeyondWall(ui.area, probe)).toBe(false);

  // A new map gets its own random wall.
  await page.evaluate(() => { Math.random = () => 0.999; });
  await page.getByRole("button", { name: "NEW MAP", exact: true }).click();
  await page.mouse.move(0, 0);
  expect(await isBeyondWall(ui.area, probe)).toBe(true);
});

test("a new wall that leaves polygons outside it flags them until they are fixed", async ({ page }) => {
  await page.goto("/map-editor.html");
  const ui = tools(page);
  const check = playability(page);
  await ui.draw.click();
  // Inside the medium wall, but partly beyond the deepest cut.
  await drawPolygon(page, [{ x: 110, y: 60 }, { x: 220, y: 70 }, { x: 160, y: 140 }]);
  await expect(check.title).toHaveText("PLAYABLE");

  await page.evaluate(() => { Math.random = () => 0.999; });
  await page.getByRole("button", { name: "Randomize wall" }).click();
  await expect(check.title).toHaveText("NOT PLAYABLE");
  await expect(check.detail).toContainText("1 polygon reaches outside the arena wall.");
  await page.getByLabel("Map name").fill("Too deep");
  await expect(page.getByRole("button", { name: "SAVE MAP" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "SAVE MAP" })).toHaveAttribute("title",
    "The map is not playable yet. See the check below the map.");

  await page.evaluate(() => { Math.random = () => 0.5; });
  await page.getByRole("button", { name: "Randomize wall" }).click();
  await expect(check.title).toHaveText("PLAYABLE");
  await page.getByRole("button", { name: "SAVE MAP" }).click();
  await expect(page.getByRole("status")).toHaveText("SAVED");
});

test("undo and redo step through points, polygons, deletions, and walls", async ({ page }) => {
  await page.goto("/map-editor.html");
  const ui = tools(page);
  const undo = page.getByRole("button", { name: "Undo", exact: true });
  const redo = page.getByRole("button", { name: "Redo", exact: true });
  await expect(ui.draw).toBeEnabled();
  await expect(undo).toBeDisabled();
  await expect(redo).toBeDisabled();

  await ui.draw.click();
  await drawPolygon(page, square);
  await expect(ui.count).toHaveText("1 POLYGON");
  await clickMap(page, { x: 600, y: 100 });
  await clickMap(page, { x: 900, y: 100 });
  await expect(ui.hint).toContainText("2 of 3 points placed");

  // Undo removes the last point, then the next, then the closed polygon comes back as an unfinished one.
  await undo.click();
  await expect(ui.hint).toContainText("1 of 3 points placed");
  await undo.click();
  await expect(ui.hint).toHaveText("Click in the map to place the first point.");
  await undo.click();
  await expect(ui.count).toHaveText("0 POLYGONS");
  await expect(ui.hint).toContainText("4 points placed");
  await expect(redo).toBeEnabled();

  // Redo closes it again; keyboard shortcuts work too.
  await redo.click();
  await expect(ui.count).toHaveText("1 POLYGON");
  await page.keyboard.press("Control+z");
  await expect(ui.count).toHaveText("0 POLYGONS");
  await page.keyboard.press("Control+Shift+z");
  await expect(ui.count).toHaveText("1 POLYGON");

  // Deleting a polygon and a new wall can be undone.
  await ui.erase.click();
  await clickMap(page, { x: 200, y: 200 });
  await expect(ui.count).toHaveText("0 POLYGONS");
  await undo.click();
  await expect(ui.count).toHaveText("1 POLYGON");
  await page.evaluate(() => { Math.random = () => 0; });
  await page.getByRole("button", { name: "Randomize wall" }).click();
  await page.mouse.move(0, 0);
  expect(await isBeyondWall(ui.area, probe)).toBe(false);
  await undo.click();
  await page.mouse.move(0, 0);
  expect(await isBeyondWall(ui.area, { x: 70, y: 50 })).toBe(true);

  // A new edit clears what could be redone; opening another map starts a new history.
  await clickMap(page, { x: 200, y: 200 });
  await expect(redo).toBeDisabled();
  await expect(undo).toBeEnabled();
  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "NEW MAP", exact: true }).click();
  await expect(undo).toBeDisabled();
  await expect(redo).toBeDisabled();
});

test("a new random wall on an untouched new map is an unsaved change", async ({ page }) => {
  await page.goto("/map-editor.html");
  const status = page.getByRole("status");
  await expect(page.getByRole("button", { name: "Randomize wall" })).toBeEnabled();
  await expect(status).toHaveText("");
  await page.evaluate(() => { Math.random = () => 0; });
  await page.getByRole("button", { name: "Randomize wall" }).click();
  await expect(status).toHaveText("UNSAVED CHANGES");

  // Leaving asks first.
  let prompted = false;
  page.once("dialog", (dialog) => {
    prompted = true;
    void dialog.dismiss();
  });
  await page.getByRole("button", { name: "NEW MAP", exact: true }).click();
  expect(prompted).toBe(true);
  await expect(status).toHaveText("UNSAVED CHANGES");
});

test("polygons from older maps that reach outside the wall are flagged and block saving", async ({ page }) => {
  const inside = [{ x: 300, y: 200 }, { x: 500, y: 200 }, { x: 500, y: 400 }, { x: 300, y: 400 }];
  const corner = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }];
  await page.addInitScript(({ key, polygons }) => {
    if (!localStorage.getItem(key)) {
      const time = new Date(0).toISOString();
      localStorage.setItem(key, JSON.stringify({
        version: 2,
        maps: [{ id: "old", name: "Old corner", createdAt: time, updatedAt: time, polygons }]
      }));
    }
  }, { key: STORAGE_KEY, polygons: [inside, corner] });
  await page.goto("/map-editor.html");
  const check = playability(page);
  await expect(check.title).toHaveText("NOT PLAYABLE");
  await expect(check.detail).toHaveText("1 polygon reaches outside the arena wall. The polygons outlined in red need to " +
    "be deleted and redrawn inside the wall, or randomize the wall again. The map cannot be saved until it is playable.");
  await page.mouse.move(0, 0);
  // The polygon's edge inside the wall is outlined in red.
  const [red, green] = await pixel(tools(page).area, { x: 100, y: 90 });
  expect(red).toBeGreaterThan(green);
  await expect(page.getByRole("button", { name: "SAVE MAP" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "SAVE MAP" })).toHaveAttribute("title",
    "The map is not playable yet. See the check below the map.");

  // Deleting it makes the map playable again.
  await tools(page).erase.click();
  await clickMap(page, { x: 90, y: 90 });
  await expect(check.title).toHaveText("PLAYABLE");
  await page.getByRole("button", { name: "SAVE MAP" }).click();
  await expect(page.getByRole("status")).toHaveText("SAVED");
  expect(await storedPolygons(page)).toEqual([[inside]]);
});

test("the editor is disabled when the default settings cannot be loaded", async ({ page }) => {
  await page.route("**/config.json", (route) => route.fulfill({ status: 500, body: "broken" }));
  await page.goto("/map-editor.html");
  await expect(page.locator("#map-error")).toHaveText("Could not load config.json (500). The default settings are " +
    "needed to check that maps are playable. Correct config.json and reload the page.");
  await expect(playability(page).box).toBeHidden();
  await expect(page.locator("#edit-mode-title")).toHaveText("EDITING UNAVAILABLE");

  for (const control of [editor(page).select, page.getByLabel("Map name"),
    page.getByRole("button", { name: "SAVE MAP" }), tools(page).draw, tools(page).erase]) {
    await expect(control).toBeDisabled();
  }
});

test("editor polygons are drawn exactly like obstacles in the game", async ({ page }) => {
  await page.goto("/map-editor.html");
  await expect(tools(page).draw).toBeEnabled();
  const shape = [{ x: 400, y: 200 }, { x: 640, y: 160 }, { x: 760, y: 420 }, { x: 520, y: 560 }, { x: 360, y: 400 }];
  const result = await page.evaluate(async (obstacle) => {
    // Module paths are only known to the dev server, so they are loaded through a variable.
    const load = (path: string) => import(path);
    const [{ Game }, { render }, { drawEditor }, { loadConfig }, { edges }] = await Promise.all([
      load("/src/game.ts"), load("/src/render.ts"), load("/src/map-editor-view.ts"), load("/src/config.ts"),
      load("/src/geometry.ts")
    ]);
    const make = () => {
      const canvas = document.createElement("canvas");
      canvas.style.width = "600px";
      canvas.style.display = "block";
      document.body.append(canvas);
      return canvas;
    };
    const config = await loadConfig();
    const boundary = [{ x: 0, y: 0 }, { x: 1200, y: 0 }, { x: 1200, y: 720 }, { x: 0, y: 720 }];
    const arena = {
      width: 1200,
      height: 720,
      boundary,
      obstacles: [obstacle],
      walls: [boundary, obstacle].flatMap(edges),
      spawnPoints: [{ x: 100, y: 600 }]
    };
    const gameCanvas = make();
    render(gameCanvas, new Game({ ...config, bots: { ...config.bots, count: 0 } }, () => 0.5, arena));
    const editorCanvas = make();
    // Draw twice with other state in between, as happens while the pointer moves.
    const view = {
      tool: "none", boundary, polygons: [obstacle], draft: [], pointer: null, pointerValid: true, hovered: -1, playability: null
    };
    drawEditor(editorCanvas, { ...view, tool: "draw", draft: [{ x: 100, y: 100 }, { x: 200, y: 100 }], pointer: { x: 150, y: 300 } });
    drawEditor(editorCanvas, view);
    const pixels = (canvas: HTMLCanvasElement) =>
      canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data;
    const game = pixels(gameCanvas);
    const editor = pixels(editorCanvas);
    const scale = editorCanvas.width / 1200;
    // Compare pixels well inside the polygon (3 map units from every edge), where neither background shows through.
    const inside = (x: number, y: number) => {
      let odd = false;

      for (let i = 0, j = obstacle.length - 1; i < obstacle.length; j = i++) {
        const a = obstacle[i];
        const b = obstacle[j];

        if ((a.y > y) !== (b.y > y) && x < (b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x) {
          odd = !odd;
        }
      }

      return odd && obstacle.every((a, i) => {
        const b = obstacle[(i + 1) % obstacle.length];
        const t = Math.max(0, Math.min(1, ((x - a.x) * (b.x - a.x) + (y - a.y) * (b.y - a.y)) /
          ((b.x - a.x) ** 2 + (b.y - a.y) ** 2)));
        return Math.hypot(a.x + t * (b.x - a.x) - x, a.y + t * (b.y - a.y) - y) > 3;
      });
    };
    let compared = 0;
    let different = 0;
    const colours = new Set<string>();

    for (let py = 0; py < editorCanvas.height; py++) {
      for (let px = 0; px < editorCanvas.width; px++) {
        if (!inside((px + 0.5) / scale, (py + 0.5) / scale)) {
          continue;
        }

        const offset = (py * editorCanvas.width + px) * 4;
        compared++;
        colours.add(Array.from(editor.subarray(offset, offset + 4)).join());

        if ([0, 1, 2, 3].some((channel) => game[offset + channel] !== editor[offset + channel])) {
          different++;
        }
      }
    }

    return { sameSize: gameCanvas.width === editorCanvas.width && gameCanvas.height === editorCanvas.height, compared, different, colours: colours.size };
  }, shape);
  expect(result.sameSize).toBe(true);
  expect(result.compared).toBeGreaterThan(10000);
  expect(result.different).toBe(0);
  // The diagonal texture means the inside is not a single flat colour.
  expect(result.colours).toBeGreaterThan(1);
});
