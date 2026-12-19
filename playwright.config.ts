import { defineConfig } from "@playwright/test";
import { APP_PORT } from "./tests/e2e/helpers/env.ts";

// No `webServer`: globalSetup spawns the stub and the app in a deterministic order.
export default defineConfig({
  testDir: "tests/e2e",
  globalSetup: "./tests/e2e/global-setup.ts",
  globalTeardown: "./tests/e2e/global-teardown.ts",
  // Specs share one app, one stub and one DB; keep them serial.
  workers: 1,
  fullyParallel: false,
  timeout: 30_000,
  use: { baseURL: `http://127.0.0.1:${APP_PORT}` },
  projects: [{ name: "chromium", use: { browserName: "chromium" } }],
});
