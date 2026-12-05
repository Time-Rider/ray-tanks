import { test, expect, type CDPSession, type Page } from "@playwright/test";
import { validateConfig } from "../../src/config.ts";
import { chooseOnSlider } from "../ui-helpers.ts";

// Real touches, several at once, are sent through Chromium's DevTools protocol.
test.skip(({ browserName }) => browserName !== "chromium", "Multi-touch is sent with Chromium's DevTools protocol.");

type Point = { x: number; y: number; id: number };

/** A solo match on an empty arena, steered from `side`, with the player's position and shots recorded. */
async function prepare(page: Page, side: "left" | "right" = "left"): Promise<void> {
  await page.route("**/config.json", async (route) => {
    const response = await route.fetch();
    const config = validateConfig(await response.json());
    config.bots.count = 0;
    config.arena.obstacleMinCount = 0;
    config.arena.obstacleMaxCount = 0;
    config.tank.spawnProtectionSeconds = 0;
    config.controls.steeringSide = side;
    await route.fulfill({ response, json: config });
  });
  await page.addInitScript(() => {
    Math.random = () => 0.5;
    const fillText = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (text, x, y, maxWidth) {
      if (text === "▾ YOU") {
        this.canvas.dataset.playerX = String(x);
        this.canvas.dataset.playerY = String(y);
      }

      Reflect.apply(fillText, this, maxWidth === undefined ? [text, x, y] : [text, x, y, maxWidth]);
    };
    const beginPath = CanvasRenderingContext2D.prototype.beginPath;
    CanvasRenderingContext2D.prototype.beginPath = function () {
      if (this.lineCap === "round" && this.canvas.id === "game") {
        this.canvas.dataset.beamDraws = String(Number(this.canvas.dataset.beamDraws ?? 0) + 1);
      }

      beginPath.call(this);
    };
  });
  await page.goto("/");
  await expect(page.locator("#match-status")).toHaveText("READY");
}

async function player(page: Page): Promise<{ x: number; y: number }> {
  return page.locator("#game").evaluate((canvas: HTMLCanvasElement) => ({
    x: Number(canvas.dataset.playerX), y: Number(canvas.dataset.playerY)
  }));
}

async function beamDraws(page: Page): Promise<number> {
  return page.locator("#game").evaluate((canvas: HTMLCanvasElement) => Number(canvas.dataset.beamDraws ?? 0));
}

/** Points on the arena's region, as shares of its width and height. */
async function zonePoint(page: Page, across: number, down: number, id: number): Promise<Point> {
  const box = await page.locator(".canvas-wrap").boundingBox();
  if (!box) {
    throw new Error("The arena is not shown.");
  }

  return { x: box.x + box.width * across, y: box.y + box.height * down, id };
}

/** Fingers land (`touchStart`: every finger down afterwards), move (`touchMove`), or lift (`touchEnd`: the ones lifted). */
async function touch(cdp: CDPSession, type: "touchStart" | "touchMove" | "touchEnd", touchPoints: Point[]): Promise<void> {
  await cdp.send("Input.dispatchTouchEvent", { type, touchPoints });
}

/** Starts the match full screen, so the whole arena is on the screen. */
async function startFullScreen(page: Page): Promise<void> {
  await page.locator("#fullscreen-button").tap();
  await expect(page.locator(".arena-frame")).toHaveClass(/is-fullscreen/);
  await page.getByRole("button", { name: "START", exact: true }).tap();
  await expect(page.locator("#match-status")).toHaveText("IN PROGRESS");
}

test("dragging on the steering side drives the tank where the thumb points while the other hand fires", async ({ page }) => {
  await prepare(page);
  await expect(page.locator("#overlay-message")).toContainText("Drag on the left side to steer and drive, tap the right side to fire");
  await startFullScreen(page);
  const cdp = await page.context().newCDPSession(page);
  const start = await player(page);

  // The thumb lands on the left and slides right, past the aiming ring: the tank turns right and drives there.
  const thumb = await zonePoint(page, 0.25, 0.5, 1);
  await touch(cdp, "touchStart", [thumb]);
  await expect(page.locator(".touch-stick")).toBeVisible();
  await touch(cdp, "touchMove", [{ ...thumb, x: thumb.x + 70 }]);
  await expect.poll(async () => (await player(page)).x - start.x, { timeout: 5000 }).toBeGreaterThan(60);

  // A tap on the right fires while the thumb keeps steering; a ring briefly marks it.
  await page.evaluate(() => {
    const layer = document.querySelector(".touch-layer") as HTMLElement;
    new MutationObserver((changes) => {
      const rings = changes.flatMap((change) => [...change.addedNodes]).filter((node) => (node as Element).classList?.contains("touch-shot"));
      layer.dataset.rings = String(Number(layer.dataset.rings ?? 0) + rings.length);
    }).observe(layer, { childList: true });
  });
  const shots = await beamDraws(page);
  const held = { ...thumb, x: thumb.x + 70 };
  const finger = await zonePoint(page, 0.75, 0.5, 2);
  await touch(cdp, "touchStart", [held, finger]);
  await touch(cdp, "touchEnd", [finger]);
  await expect.poll(() => beamDraws(page)).toBeGreaterThan(shots);
  await expect(page.locator(".touch-layer")).toHaveAttribute("data-rings", "1");
  // The ring goes once shown.
  await expect(page.locator(".touch-shot")).toHaveCount(0);
  const moving = await player(page);
  await page.waitForTimeout(200);
  expect((await player(page)).x).toBeGreaterThan(moving.x);

  // Lifting the thumb stops the tank and hides the stick.
  await touch(cdp, "touchEnd", [held]);
  await expect(page.locator(".touch-stick")).toBeHidden();
  await page.waitForTimeout(100);
  const stopped = await player(page);
  await page.waitForTimeout(300);
  expect(await player(page)).toEqual(stopped);
  await expect(page.locator("#match-status")).toHaveText("IN PROGRESS");
});

test("with steering set to the right side, the right steers and the left fires", async ({ page }) => {
  await prepare(page, "right");
  await expect(page.locator("#overlay-message")).toContainText("Drag on the right side to steer and drive, tap the left side to fire");
  await startFullScreen(page);
  const cdp = await page.context().newCDPSession(page);
  const start = await player(page);

  const thumb = await zonePoint(page, 0.75, 0.5, 1);
  await touch(cdp, "touchStart", [thumb]);
  const held = { ...thumb, y: thumb.y + 70 };
  await touch(cdp, "touchMove", [held]);
  await expect.poll(async () => (await player(page)).y - start.y, { timeout: 5000 }).toBeGreaterThan(60);
  await touch(cdp, "touchEnd", [held]);

  const shots = await beamDraws(page);
  await page.locator(".canvas-wrap").tap({ position: { x: 30, y: 60 } });
  await expect.poll(() => beamDraws(page)).toBeGreaterThan(shots);
});

test("touches in the play area keep the match going; a touch outside pauses it, and then the arena ignores touches", async ({ page }) => {
  await prepare(page);
  await page.getByRole("button", { name: "START", exact: true }).tap();
  await expect(page.locator("#match-status")).toHaveText("IN PROGRESS");
  await page.locator(".arena-top").tap({ position: { x: 10, y: 10 } });
  await expect(page.locator("#match-status")).toHaveText("IN PROGRESS");

  await page.getByRole("heading", { name: "LEADERBOARD" }).tap();
  await expect(page.locator("#match-status")).toHaveText("PAUSED");
  await expect(page.locator("#overlay-message")).toHaveText("Tap Resume to continue.");
  const shots = await beamDraws(page);
  const position = await player(page);
  await page.locator(".canvas-wrap").tap({ position: { x: 10, y: 10 } });
  await page.waitForTimeout(300);
  expect(await beamDraws(page)).toBe(shots);
  expect(await player(page)).toEqual(position);
  await expect(page.locator("#match-status")).toHaveText("PAUSED");
});

test("the steering side is chosen in Settings, on the Gameplay tab", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("#match-status")).toHaveText("READY");
  await page.getByRole("button", { name: "Settings" }).tap();
  const dialog = page.getByRole("dialog", { name: "SETTINGS" });
  const side = dialog.getByLabel("Touch steering side");
  await expect(side).toHaveAttribute("aria-valuetext", "Left");
  await expect(side).toHaveAccessibleDescription(/Tap the other side to fire/);
  await chooseOnSlider(side, "Right");
  await dialog.getByRole("button", { name: "APPLY & RESTART" }).tap();
  await expect(dialog).toBeHidden();
  await expect(page.locator("#overlay-message")).toContainText("Drag on the right side to steer and drive, tap the left side to fire");
});
