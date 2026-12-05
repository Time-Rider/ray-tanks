import { defineConfig, devices } from "@playwright/test";
import { devNull } from "node:os";

process.env.PLAYWRIGHT_LAST_RUN_OUTPUT_FILE = devNull;

type BrowserName = "chromium" | "firefox" | "webkit";
const browser = (process.env.PLAYWRIGHT_BROWSER ?? "chromium") as BrowserName;
const browserDevices = new Map([
  ["chromium", devices["Desktop Chrome"]],
  ["firefox", devices["Desktop Firefox"]],
  ["webkit", devices["Desktop Safari"]]
]);
const device = browserDevices.get(browser);
if (!device) {
  throw new Error(`Unsupported Playwright browser: ${browser}`);
}

/**
 * The phones and tablets the game targets, in both orientations: project name and Playwright device.
 * They run the tests in e2e/mobile; the desktop project runs all the others.
 */
const mobileDevices = [
  ["iphone-15", "iPhone 15"],
  ["iphone-15-landscape", "iPhone 15 landscape"],
  ["galaxy-s24", "Galaxy S24"],
  ["galaxy-s24-landscape", "Galaxy S24 landscape"],
  ["ipad-pro-11", "iPad Pro 11"],
  ["ipad-pro-11-landscape", "iPad Pro 11 landscape"]
] as const;
const MOBILE_DIR = "**/e2e/mobile/**";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  preserveOutput: "never",
  reporter: "list",
  use: {
    baseURL: "http://127.0.0.1:4178"
  },
  projects: [
    {
      name: browser,
      testIgnore: MOBILE_DIR,
      use: { ...device }
    },
    // Devices are emulated (screen size, pixel density, touch) in the selected browser, so iPhones and iPads
    // also run in Chromium by default. Firefox cannot emulate mobile devices, so it only runs the desktop tests.
    ...(browser === "firefox" ? [] : mobileDevices.map(([name, mobile]) => ({
      name,
      testMatch: `${MOBILE_DIR}/*.spec.ts`,
      use: { ...devices[mobile], browserName: browser }
    })))
  ],
  webServer: {
    command: "npm run dev -- --port 4178 --strictPort",
    url: "http://127.0.0.1:4178/",
    reuseExistingServer: !process.env.CI,
    timeout: 30000
  }
});
