import { test, expect } from "@playwright/test";

// The play area (the arena and its frame) is the game: clicks in it keep the match going.

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    // Beams are the only paths drawn with round caps; counting them counts the shots drawn.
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
  await page.getByRole("button", { name: "START", exact: true }).click();
  await expect(page.locator("#match-status")).toHaveText("IN PROGRESS");
});

test("clicking anywhere in the play area keeps the match going and the keyboard on the game; clicking outside pauses", async ({ page }) => {
  const playArea = page.getByRole("group", { name: "Tank combat arena" });
  await expect(playArea).toBeFocused();

  for (const target of [page.locator(".arena-top"), page.locator("#game"), page.locator(".controls-strip")]) {
    await target.click({ position: { x: 10, y: 10 } });
    await expect(page.locator("#match-status")).toHaveText("IN PROGRESS");
    await expect(playArea).toBeFocused();
  }

  await page.getByRole("heading", { name: "LEADERBOARD" }).click();
  await expect(page.locator("#match-status")).toHaveText("PAUSED");
});

test("mouse clicks on the arena neither steer nor fire: touch controls answer only to touch", async ({ page }) => {
  // Wait for the start protection to pass, so a shot could be fired.
  await page.waitForTimeout(2200);
  const box = await page.locator("#game").boundingBox();
  expect(box).toBeTruthy();
  await page.locator("#game").evaluate((canvas: HTMLCanvasElement) => {
    canvas.dataset.beamDraws = "0";
  });
  await page.mouse.click((box?.x ?? 0) + (box?.width ?? 0) * 0.75, (box?.y ?? 0) + (box?.height ?? 0) / 2);
  await page.mouse.click((box?.x ?? 0) + (box?.width ?? 0) * 0.25, (box?.y ?? 0) + (box?.height ?? 0) / 2);
  await page.waitForTimeout(300);
  expect(await page.locator("#game").evaluate((canvas: HTMLCanvasElement) => Number(canvas.dataset.beamDraws ?? 0))).toBe(0);
  await expect(page.locator(".touch-stick")).toBeHidden();
  await expect(page.locator("#match-status")).toHaveText("IN PROGRESS");
});
