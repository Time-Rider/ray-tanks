import { readFileSync } from "node:fs";
import { chromium } from "@playwright/test";

// Renders public/icon.svg to the PNG icons phones need (iOS only takes PNG): `npm run icons`.
const sizes: readonly [string, number][] = [
  ["apple-touch-icon.png", 180],
  ["icon-192.png", 192],
  ["icon-512.png", 512]
];
const svg = readFileSync(new URL("../public/icon.svg", import.meta.url), "utf8");
const browser = await chromium.launch();

try {
  const page = await browser.newPage();

  for (const [file, size] of sizes) {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(`<style>html, body { margin: 0 } svg { display: block; width: 100vw; height: 100vh }</style>${svg}`);
    await page.screenshot({ path: new URL(`../public/${file}`, import.meta.url).pathname });
    console.log(`public/${file}: ${size} × ${size}`);
  }
} finally {
  await browser.close();
}
