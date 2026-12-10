import { existsSync } from "node:fs";
import { chromium, defineConfig, devices } from "@playwright/test";

const port = Number.parseInt(process.env.E2E_PORT ?? "4173", 10);
const baseURL = `http://127.0.0.1:${port}`;

const hasBundledChromium = existsSync(chromium.executablePath());
const hasMacChrome =
  process.platform === "darwin" &&
  existsSync("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome");

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 30_000,
  expect: {
    timeout: 8_000,
  },
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL,
    trace: "on-first-retry",
    screenshot: "only-on-failure",
    viewport: { width: 1280, height: 800 },
  },
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1280, height: 800 },
        ...(!hasBundledChromium && hasMacChrome ? { channel: "chrome" as const } : {}),
      },
    },
  ],
  webServer: {
    command: `E2E_PORT=${port} ./node_modules/.bin/tsx e2e/test-server.ts`,
    url: `${baseURL}/api/health`,
    reuseExistingServer: false,
    timeout: 25_000,
    stdout: "pipe",
    stderr: "pipe",
  },
});
