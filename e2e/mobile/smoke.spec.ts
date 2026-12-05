import { test, expect } from "@playwright/test";

// Basic checks on every phone and tablet project: the page starts, the arena is drawn, and touch works.

test("the page loads on a touch device and draws the arena within the screen width", async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await expect(page.locator("#match-status")).toHaveText("READY");

  // The project really emulates the device: its screen width and touch input.
  const viewport = testInfo.project.use.viewport;
  expect(viewport).toBeTruthy();
  const device = await page.evaluate(() => ({ width: innerWidth, touchPoints: navigator.maxTouchPoints }));
  expect(device.width).toBe(viewport?.width);
  expect(device.touchPoints).toBeGreaterThan(0);

  const canvas = page.locator("#game");
  await expect(canvas).toBeVisible();
  const box = await canvas.boundingBox();
  expect(box).toBeTruthy();
  expect(box?.x).toBeGreaterThanOrEqual(0);
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(device.width);
  expect(box?.height).toBeGreaterThan(0);
  // Nothing makes the page scroll sideways.
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(device.width);

  // The arena has been drawn: an empty canvas is transparent, the arena is opaque and not a flat color.
  await expect.poll(() => canvas.evaluate((element: HTMLCanvasElement) => {
    const ctx = element.getContext("2d");

    if (!ctx || element.width === 0 || element.height === 0) {
      return "no canvas";
    }

    const colors = new Set<string>();

    for (let row = 1; row < 10; row++) {
      for (let column = 1; column < 10; column++) {
        const [r, g, b, a] = ctx.getImageData(Math.floor(element.width * column / 10), Math.floor(element.height * row / 10), 1, 1).data;

        if (a !== 255) {
          return "not drawn";
        }

        colors.add(`${r},${g},${b}`);
      }
    }

    return colors.size > 1 ? "drawn" : "flat";
  })).toBe("drawn");

  expect(errors).toEqual([]);
});

test("tapping Start begins the match", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("#match-status")).toHaveText("READY");
  await page.getByRole("button", { name: "START", exact: true }).tap();
  await expect(page.locator("#match-status")).toHaveText("IN PROGRESS");
});
