// Smoke test of a full build (tests/smoke/), run by deploy.yml before it
// deploys and by CI on the fixture: `pnpm test:smoke` after `pnpm build`.
// Same server as playwright.config.ts; one browser project.

import { defineConfig, devices } from "@playwright/test";
import base from "./playwright.config.ts";

export default defineConfig({
  ...base,
  testDir: "tests/smoke",
  outputDir: "test-results/smoke",
  // One project, one worker: the smoke run is short and reads the snapshot once.
  fullyParallel: false,
  workers: 1,
  projects: [{ name: "smoke", use: { ...devices["Desktop Chrome"], colorScheme: "light" } }],
});
