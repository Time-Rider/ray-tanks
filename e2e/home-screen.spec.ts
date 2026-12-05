import { test, expect } from "@playwright/test";

test("the game can be added to a Home Screen: it has a manifest, icons, and iOS's full-screen settings", async ({ page, request }) => {
  await page.goto("/");
  const head = page.locator("head");
  await expect(head.locator('meta[name="viewport"]')).toHaveAttribute("content", /viewport-fit=cover/);
  await expect(head.locator('meta[name="apple-mobile-web-app-capable"]')).toHaveAttribute("content", "yes");
  await expect(head.locator('meta[name="apple-mobile-web-app-status-bar-style"]')).toHaveAttribute("content", "black-translucent");
  await expect(head.locator('meta[name="apple-mobile-web-app-title"]')).toHaveAttribute("content", "Ray Tansk");

  const manifestUrl = new URL(await head.locator('link[rel="manifest"]').getAttribute("href") ?? "", page.url());
  const manifest = await (await request.get(manifestUrl.href)).json();
  expect(manifest).toMatchObject({ short_name: "Ray Tansk", display: "fullscreen", start_url: "./", scope: "./" });

  // Every icon loads at its stated size, including the iOS one (180 × 180, PNG) and a maskable one for Android.
  const icons: { src: string; sizes: string; type: string; purpose: string }[] = manifest.icons;
  expect(icons.some((icon) => icon.purpose === "maskable")).toBe(true);
  const appleIcon = new URL(await head.locator('link[rel="apple-touch-icon"]').getAttribute("href") ?? "", page.url());
  const images = [...icons.filter((icon) => icon.type === "image/png").map((icon) => ({ url: new URL(icon.src, manifestUrl).href, size: icon.sizes })),
    { url: appleIcon.href, size: "180x180" }];

  for (const image of images) {
    const size = await page.evaluate(async (url) => {
      const element = new Image();
      element.src = url;
      await element.decode();
      return `${element.naturalWidth}x${element.naturalHeight}`;
    }, image.url);
    expect(size, image.url).toBe(image.size);
  }
});
