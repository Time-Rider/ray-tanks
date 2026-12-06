import { test, expect, type Page } from "@playwright/test";
import { validateConfig, type GameConfig } from "../src/config.ts";
import { chooseMode, modeButton } from "./ui-helpers.ts";

/** One bot, no obstacles, a tiny vision radius, and fixed randomness, so the bot is always outside the vision. */
async function prepare(page: Page, change: (config: GameConfig) => void = () => {}): Promise<void> {
  await page.route("**/config.json", async (route) => {
    const response = await route.fetch();
    const config = validateConfig(await response.json());
    config.bots.count = 1;
    config.arena.obstacleMinCount = 0;
    config.arena.obstacleMaxCount = 0;
    // Bots shoot after half a cooldown at first (Math.random is 0.5), so this one waits 30 seconds.
    config.laser.cooldownSeconds = 60;
    config.fog.visionRadius = 10;
    config.fog.fadeWidth = 5;
    // Crate effects would change the behavior these mode tests exercise.
    config.crates.enabled = false;
    change(config);
    await route.fulfill({ response, json: config });
  });

  await page.addInitScript(() => {
    Math.random = () => 0.5;
    const fillText = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (text, x, y, maxWidth) {
      const data = this.canvas.dataset;

      if (text === "▾ YOU") {
        // Where the player's label lands on the canvas, and the zoom, in canvas pixels per arena unit.
        const transform = this.getTransform();
        const screen = transform.transformPoint(new DOMPoint(x, y));
        data.playerX = String(x);
        data.playerScreenX = String(screen.x);
        data.playerScreenY = String(screen.y);
        data.zoom = String(transform.a);
      }

      if (String(text).startsWith("KILL CAM")) {
        data.killCam = String(text);
        data.killCamDraws = String(Number(data.killCamDraws ?? 0) + 1);
      }

      if (text === "NOVA") {
        data.botDraws = String(Number(data.botDraws ?? 0) + 1);
        data.beamsBeforeBot ??= data.beamDraws ?? "0";
      }

      if (maxWidth === undefined) {
        fillText.call(this, text, x, y);
      } else {
        fillText.call(this, text, x, y, maxWidth);
      }
    };
    // The fog is the only image the game makes pixel by pixel; cached pictures, such as the arena, are drawn
    // with shapes. Canvases given pixels are marked, so only the fog counts when it is drawn on the game canvas.
    const putImageData = CanvasRenderingContext2D.prototype.putImageData;
    CanvasRenderingContext2D.prototype.putImageData = function (this: CanvasRenderingContext2D, ...args: unknown[]) {
      this.canvas.dataset.pixels = "true";
      return Reflect.apply(putImageData, this, args);
    } as typeof putImageData;
    const drawImage = CanvasRenderingContext2D.prototype.drawImage;
    CanvasRenderingContext2D.prototype.drawImage = function (this: CanvasRenderingContext2D, ...args: unknown[]) {
      if (args[0] instanceof HTMLCanvasElement && args[0].dataset.pixels && this.canvas.id === "game") {
        this.canvas.dataset.fogDraws = String(Number(this.canvas.dataset.fogDraws ?? 0) + 1);
        // Where the fog starts on the canvas, in canvas pixels.
        const corner = this.getTransform().transformPoint(new DOMPoint(Number(args[1]), Number(args[2])));
        this.canvas.dataset.fogLeft = String(corner.x);
      }

      return Reflect.apply(drawImage, this, args);
    } as typeof drawImage;
    const beginPath = CanvasRenderingContext2D.prototype.beginPath;
    CanvasRenderingContext2D.prototype.beginPath = function () {
      if (this.lineCap === "round") {
        this.canvas.dataset.beamDraws = String(Number(this.canvas.dataset.beamDraws ?? 0) + 1);
      }

      beginPath.call(this);
    };
  });

  await page.goto("/");
  await expect(modeButton(page, "clear-sight")).toBeEnabled();
  await page.getByRole("button", { name: "START", exact: true }).click();
  await expect(page.locator("#match-status")).toHaveText("IN PROGRESS");
}

/** How many times the bot is drawn during `milliseconds` of play. */
async function botDrawsDuring(page: Page, milliseconds: number): Promise<number> {
  await page.locator("#game").evaluate((canvas: HTMLCanvasElement) => {
    delete canvas.dataset.botDraws;
  });
  await page.waitForTimeout(milliseconds);
  return page.locator("#game").evaluate((canvas: HTMLCanvasElement) => Number(canvas.dataset.botDraws ?? 0));
}

/** How many times fog is drawn on the arena canvas during `milliseconds` of play. */
async function fogDrawsDuring(page: Page, milliseconds: number): Promise<number> {
  await page.locator("#game").evaluate((canvas: HTMLCanvasElement) => {
    delete canvas.dataset.fogDraws;
  });
  await page.waitForTimeout(milliseconds);
  return page.locator("#game").evaluate((canvas: HTMLCanvasElement) => Number(canvas.dataset.fogDraws ?? 0));
}

/** Mean brightness of the arena canvas, 0 to 255. */
async function brightness(page: Page): Promise<number> {
  return page.locator("#game").evaluate((canvas: HTMLCanvasElement) => {
    const copy = document.createElement("canvas");
    copy.width = canvas.width;
    copy.height = canvas.height;
    const ctx = copy.getContext("2d");

    if (!ctx) {
      throw new Error("No canvas context.");
    }

    ctx.drawImage(canvas, 0, 0);
    const data = ctx.getImageData(0, 0, copy.width, copy.height).data;
    let total = 0;

    for (let index = 0; index < data.length; index += 4) {
      total += (data[index] + data[index + 1] + data[index + 2]) / 3;
    }

    return total / (data.length / 4);
  });
}

test("the mode picker starts in Clear Sight, and Fog of War starts a new match that hides distant tanks", async ({ page }) => {
  await prepare(page);
  const modes = page.getByRole("group", { name: "Mode" }).getByRole("button");
  expect(await modes.evaluateAll((buttons) => buttons.map((button) => button.getAttribute("aria-label")))).toEqual(
    ["Clear Sight", "Fog of War", "Periscope"]);
  await expect(modeButton(page, "clear-sight")).toHaveAttribute("aria-pressed", "true");
  await expect(modeButton(page, "fog-of-war")).toHaveAttribute("aria-pressed", "false");
  expect(await botDrawsDuring(page, 300)).toBeGreaterThan(0);
  const clear = await brightness(page);

  await page.keyboard.press("p");
  await expect(page.locator("#match-status")).toHaveText("PAUSED");
  await chooseMode(page, "fog-of-war");
  // Like choosing a map, choosing a mode starts a new arena and waits for Start.
  await expect(page.locator(".arena-frame")).toHaveAttribute("data-arena", "2");
  await expect(page.locator("#match-status")).toHaveText("READY");
  await page.getByRole("button", { name: "START", exact: true }).click();
  await expect(page.locator("#match-status")).toHaveText("IN PROGRESS");
  await expect(modeButton(page, "fog-of-war")).not.toBeFocused();
  await expect(modeButton(page, "fog-of-war")).toHaveAttribute("aria-pressed", "true");
  expect(await botDrawsDuring(page, 300)).toBe(0);
  expect(await fogDrawsDuring(page, 300)).toBeGreaterThan(0);
  // The same layout (randomness is fixed) is darker under the fog.
  expect(await brightness(page)).toBeLessThan(clear * 0.85);

  await chooseMode(page, "clear-sight");
  await expect(page.locator(".arena-frame")).toHaveAttribute("data-arena", "3");
  await page.getByRole("button", { name: "START", exact: true }).click();
  expect(await botDrawsDuring(page, 300)).toBeGreaterThan(0);
});

test("a laser cuts through the fog and reveals its shooter until the path fades", async ({ page }) => {
  await prepare(page, (config) => {
    // The bot first fires 4 seconds into the match, then every 8 seconds.
    config.bots.algorithm = "random-walk";
    config.laser.cooldownSeconds = 8;
    config.fog.revealSeconds = 0.5;
  });
  await chooseMode(page, "fog-of-war");
  await page.getByRole("button", { name: "START", exact: true }).click();
  // The bot was drawn in Clear Sight; count from the start of the fog match.
  await page.locator("#game").evaluate((canvas: HTMLCanvasElement) => {
    delete canvas.dataset.botDraws;
    delete canvas.dataset.beamsBeforeBot;
    delete canvas.dataset.beamDraws;
  });
  await expect.poll(() => page.locator("#game").evaluate((canvas: HTMLCanvasElement) =>
    Number(canvas.dataset.botDraws ?? 0)), { timeout: 15_000 }).toBeGreaterThan(0);
  // The bot stayed hidden until a beam was drawn, however long that took.
  const beamsBeforeBot = await page.locator("#game").evaluate((canvas: HTMLCanvasElement) =>
    Number(canvas.dataset.beamsBeforeBot));
  expect(beamsBeforeBot).toBeGreaterThan(0);
  await expect.poll(() => botDrawsDuring(page, 250), { timeout: 10_000 }).toBe(0);
});

test("the mode is kept for new arenas and applied settings, and fog settings are in the settings", async ({ page }) => {
  await prepare(page);
  await chooseMode(page, "fog-of-war");
  await page.getByRole("button", { name: "NEW ARENA" }).click();
  await expect(page.locator(".arena-frame")).toHaveAttribute("data-arena", "3");
  await expect(modeButton(page, "fog-of-war")).toHaveAttribute("aria-pressed", "true");
  expect(await botDrawsDuring(page, 300)).toBe(0);

  await page.getByRole("button", { name: "Settings" }).click();
  const dialog = page.getByRole("dialog", { name: "SETTINGS" });
  await dialog.getByRole("tab", { name: "Modes" }).click();
  await expect(dialog.getByLabel("Vision radius")).toHaveValue("10");
  await expect(dialog.getByLabel("Fog fade width")).toHaveValue("5");
  // A vision radius wider than the arena reveals everything.
  await dialog.getByLabel("Vision radius").fill("4000");
  await dialog.getByRole("button", { name: "APPLY & RESTART" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator(".arena-frame")).toHaveAttribute("data-arena", "4");
  await expect(modeButton(page, "fog-of-war")).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "START", exact: true }).click();
  expect(await botDrawsDuring(page, 300)).toBeGreaterThan(0);
});

test("bots in the fog leave a hidden player alone, but shoot back once the player fires", async ({ page }) => {
  await prepare(page, (config) => {
    // Use a skilled, predictable bot rather than relying on the default algorithm's decisions.
    config.bots.algorithm = "pursuit";
    config.bots.level = 10;
    config.bots.adaptive = false;
    config.tank.spawnProtectionSeconds = 0;
    config.laser.cooldownSeconds = 2;
    config.laser.maxBounces = 1;
  });
  await chooseMode(page, "fog-of-war");
  await page.getByRole("button", { name: "START", exact: true }).click();
  const botScore = page.locator(".score-row", { hasText: "NOVA" }).locator(".score");
  // The bot cannot see the player and does not score while the player stays hidden.
  await page.waitForTimeout(3000);
  await expect(botScore).toHaveText("0");
  await expect(page.locator(".score-row.is-you")).toContainText("ACTIVE");

  // Firing reveals the player; the bot turns and returns fire. The key is held for a few frames so the game sees it.
  await page.keyboard.down("Space");
  await page.waitForTimeout(200);
  await page.keyboard.up("Space");
  await expect(botScore).toHaveText("1", { timeout: 8000 });
});

async function playerDrawing(page: Page): Promise<{ x: number; screenX: number; screenY: number; zoom: number; width: number; height: number }> {
  return page.locator("#game").evaluate((canvas: HTMLCanvasElement) => ({
    x: Number(canvas.dataset.playerX),
    screenX: Number(canvas.dataset.playerScreenX),
    screenY: Number(canvas.dataset.playerScreenY),
    zoom: Number(canvas.dataset.zoom),
    width: canvas.width,
    height: canvas.height
  }));
}

test("Periscope zooms in on the player and keeps the player's tank in the middle of the view as it moves", async ({ page }) => {
  await prepare(page, (config) => {
    config.periscope.viewRadius = 150;
  });
  await page.waitForTimeout(200);
  const whole = await playerDrawing(page);
  // The whole arena fills the canvas width.
  expect(whole.zoom).toBeCloseTo(whole.width / 1200, 5);

  await chooseMode(page, "periscope");
  await page.getByRole("button", { name: "START", exact: true }).click();
  await expect(page.locator(".arena-frame")).toHaveAttribute("data-arena", "2");
  await expect(modeButton(page, "periscope")).toHaveAttribute("aria-pressed", "true");
  // The canvas keeps its size and shape; only what it shows changes.
  await expect(page.locator("#game")).toHaveCSS("aspect-ratio", "1200 / 720");
  await page.waitForTimeout(200);
  const start = await playerDrawing(page);
  expect([start.width, start.height]).toEqual([whole.width, whole.height]);
  // The view is the canvas but a sidebar of 17% of its width; its height shows 150 units above and below.
  const viewWidth = start.width - Math.round(start.width * 0.17);
  expect(start.zoom).toBeCloseTo(start.height / 2 / 150, 5);
  expect(start.zoom).toBeGreaterThan(whole.zoom * 2);
  expect(start.screenX).toBeCloseTo(viewWidth / 2, 3);
  expect(start.screenY).toBeLessThan(start.height / 2);
  expect(start.screenY).toBeGreaterThan(start.height / 2 - 60 * start.zoom);
  // The radar has no fog.
  expect(await fogDrawsDuring(page, 300)).toBe(0);

  // Driving moves the tank across the arena, but it stays in the middle of the view: the map moves instead.
  await page.keyboard.down("ArrowUp");
  await expect.poll(async () => Math.abs((await playerDrawing(page)).x - start.x)).toBeGreaterThan(40);
  await page.keyboard.up("ArrowUp");
  const moved = await playerDrawing(page);
  expect(moved.screenX).toBeCloseTo(start.screenX, 3);
  expect(moved.screenY).toBeCloseTo(start.screenY, 3);
  expect(moved.zoom).toBeCloseTo(start.zoom, 5);

  // Back in Clear Sight the whole arena is shown again.
  await chooseMode(page, "clear-sight");
  await expect(page.locator(".arena-frame")).toHaveAttribute("data-arena", "3");
  await page.waitForTimeout(200);
  expect((await playerDrawing(page)).zoom).toBeCloseTo(whole.zoom, 5);
});

test("in Periscope, a bot that destroys the player is shown on the kill cam until the player respawns", async ({ page }) => {
  await prepare(page, (config) => {
    config.tank.spawnProtectionSeconds = 0;
    config.bots.algorithm = "pursuit";
    config.bots.level = 10;
    config.bots.adaptive = false;
    config.laser.cooldownSeconds = 2;
    config.laser.maxBounces = 1;
    config.tank.respawnSeconds = 3;
  });
  await chooseMode(page, "periscope");
  await page.getByRole("button", { name: "START", exact: true }).click();
  // Firing reveals the player; the bot returns fire and the scope switches to its view.
  await page.keyboard.down("Space");
  await page.waitForTimeout(200);
  await page.keyboard.up("Space");
  await expect.poll(() => page.locator("#game").evaluate((canvas: HTMLCanvasElement) => canvas.dataset.killCam ?? ""),
    { timeout: 10_000 }).toBe("KILL CAM · NOVA");
  await expect(page.locator(".score-row.is-you")).toContainText("RESPAWNING");
  const draws = await page.locator("#game").evaluate((canvas: HTMLCanvasElement) => Number(canvas.dataset.killCamDraws));
  await expect.poll(() => page.locator("#game").evaluate((canvas: HTMLCanvasElement) =>
    Number(canvas.dataset.killCamDraws))).toBeGreaterThan(draws);
  await expect(page.locator(".score-row.is-you")).toContainText("RESPAWNING");
  await expect(page.locator(".score-row.is-you")).toContainText("ACTIVE", { timeout: 10_000 });
  await page.locator("#game").evaluate((canvas: HTMLCanvasElement) => {
    delete canvas.dataset.killCam;
  });
  await page.waitForTimeout(300);
  expect(await page.locator("#game").evaluate((canvas: HTMLCanvasElement) => canvas.dataset.killCam)).toBeUndefined();
});
