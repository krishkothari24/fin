import { defineConfig } from "@playwright/test";
import { existsSync } from "node:fs";

export default defineConfig({
  testDir: "tests",
  timeout: 30000,
  workers: 1,
  reporter: "list",
  use: {
    actionTimeout: 7000,
    baseURL: process.env.FIN_TEST_ORIGIN,
    channel: existsSync("/Applications/Google Chrome.app") ? "chrome" : undefined,
    viewport: { width: 1360, height: 920 },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
});
