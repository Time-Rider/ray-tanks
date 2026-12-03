import { defineConfig, devices } from "@playwright/test";
import { devNull } from "node:os";

process.env.PLAYWRIGHT_LAST_RUN_OUTPUT_FILE = devNull;

const browser = process.env.PLAYWRIGHT_BROWSER ?? "chromium";
const browserDevices = new Map([
  ["chromium", devices["Desktop Chrome"]],
  ["firefox", devices["Desktop Firefox"]],
  ["webkit", devices["Desktop Safari"]]
]);
const device = browserDevices.get(browser);
if (!device) {
  throw new Error(`Unsupported Playwright browser: ${browser}`);
}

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
      use: { ...device }
    }
  ],
  webServer: {
    command: "npm run dev -- --port 4178 --strictPort",
    url: "http://127.0.0.1:4178/",
    reuseExistingServer: !process.env.CI,
    timeout: 30000
  }
});
