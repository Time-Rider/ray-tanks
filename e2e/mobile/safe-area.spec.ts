import { test, expect, type Page } from "@playwright/test";

// Phones report the camera notch (or island) and the home indicator as safe-area insets; Chromium can pretend to
// have them. In landscape the notch is at a side and the indicator at the bottom; in portrait, top and bottom.
test.skip(({ browserName }) => browserName !== "chromium", "Safe-area insets are emulated with Chromium's DevTools protocol.");

async function withInsets(page: Page): Promise<{ top: number; right: number; bottom: number; left: number }> {
  const size = page.viewportSize() ?? { width: 0, height: 0 };
  const insets = size.width > size.height ? { top: 0, right: 59, bottom: 21, left: 59 } : { top: 59, right: 0, bottom: 34, left: 0 };
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets });
  return insets;
}

async function expectInside(page: Page, selector: string, insets: { top: number; right: number; bottom: number; left: number }, checkTop = true): Promise<void> {
  const box = await page.locator(selector).evaluate((element) => element.getBoundingClientRect().toJSON());
  const size = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  expect(box.left, `${selector} left`).toBeGreaterThanOrEqual(insets.left - 0.5);
  expect(box.right, `${selector} right`).toBeLessThanOrEqual(size.width - insets.right + 0.5);

  if (checkTop) {
    expect(box.top, `${selector} top`).toBeGreaterThanOrEqual(insets.top - 0.5);
  }

  expect(box.bottom, `${selector} bottom`).toBeLessThanOrEqual(size.height - insets.bottom + 0.5);
}

test("nothing is hidden behind the camera notch or the home indicator, on the page or in full screen", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("#match-status")).toHaveText("READY");
  const insets = await withInsets(page);
  // The page's content keeps clear of the sides and the top; scrolled to the end, of the bottom too.
  for (const selector of [".brand", ".top-actions", ".arena-top", "#fullscreen-button"]) {
    const box = await page.locator(selector).evaluate((element) => element.getBoundingClientRect().toJSON());
    expect(box.left, selector).toBeGreaterThanOrEqual(insets.left - 0.5);
    expect(box.right, selector).toBeLessThanOrEqual((await page.evaluate(() => innerWidth)) - insets.right + 0.5);
  }

  expect(await page.locator(".topbar").evaluate((element) => element.getBoundingClientRect().top)).toBeGreaterThanOrEqual(insets.top - 0.5);
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  // What ends the page, under the arena or beside it, ends above the home indicator (its top may be scrolled away).
  for (const selector of [".controls-strip", ".score-panel"]) {
    await expectInside(page, selector, insets, false);
  }

  await page.evaluate(() => window.scrollTo(0, 0));
  await page.locator("#fullscreen-button").tap();
  await expect(page.locator(".arena-frame")).toHaveClass(/is-fullscreen/);
  for (const selector of [".arena-top", ".canvas-wrap", "#game", "#fullscreen-button", "#overlay-button"]) {
    await expectInside(page, selector, insets);
  }

  // The frame itself still covers the whole screen, so no page shows at the edges.
  const frame = await page.locator(".arena-frame").evaluate((element) => element.getBoundingClientRect().toJSON());
  expect(frame.left).toBe(0);
  expect(frame.top).toBe(0);
  expect(frame.right).toBe(await page.evaluate(() => innerWidth));
});
