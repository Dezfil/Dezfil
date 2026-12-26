import { defineConfig, devices } from "@playwright/test";

// These journeys start their own servers of this checkout's build, one for
// each deployment they prove, so no instance runs beforehand and no shared
// sign-in is made. Name a scratch folder in DEZFIL_DATA_DIR.
export default defineConfig({
  testDir: "./e2e",
  testMatch: "built-in-basemaps.spec.ts",
  workers: 1,
  retries: 0,
  timeout: 300_000,
  expect: { timeout: 20_000 },
  reporter: [["list"]],
  use: { ...devices["Desktop Chrome"], actionTimeout: 15_000 },
});
