import { defineConfig, devices } from "@playwright/test";
import { devNull } from "node:os";

process.env.PLAYWRIGHT_LAST_RUN_OUTPUT_FILE = devNull;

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
      name: "chromium",
      use: { ...devices["Desktop Chrome"] }
    },
    {
      name: "webkit",
      use: { ...devices["Desktop Safari"] }
    }
  ],
  webServer: {
    command: "npm run dev -- --port 4178 --strictPort",
    url: "http://127.0.0.1:4178/",
    reuseExistingServer: false,
    timeout: 30000
  }
});
