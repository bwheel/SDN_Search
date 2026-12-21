import { defineConfig, devices } from "@playwright/test";

const port = 4321;

export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL: `http://localhost:${port}/SDN_Search/`,
    trace: "on-first-retry",
  },
  projects: [
    { name: "light", use: { ...devices["Desktop Chrome"], colorScheme: "light" } },
    { name: "dark", use: { ...devices["Desktop Chrome"], colorScheme: "dark" } },
  ],
  webServer: {
    // --ignore-lock keeps astro preview in the foreground (Astro 7 backgrounds it
    // when it detects an AI agent, which Playwright would read as a crash).
    command: `pnpm preview --port ${port} --ignore-lock`,
    url: `http://localhost:${port}/SDN_Search/`,
    reuseExistingServer: !process.env.CI,
  },
});
