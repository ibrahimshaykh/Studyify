import { defineConfig, devices } from "@playwright/test";
import { STORAGE_STATE } from "./e2e/paths";

// Clerk keys and the E2E_* credentials live in .env.local (Next.js loads it for the app; Playwright doesn't).
try {
  process.loadEnvFile(".env.local");
} catch {
  // CI or a shell that already exports them
}

/**
 * End-to-end run against the real app (`npm run dev`: Next + the Inngest dev worker), the dev database and the
 * real free-tier AI providers. One worker, serial projects: auth -> notes (uploads) -> rag (chat over those
 * notes); the `cleanup` teardown deletes everything the run created through the app's own DELETE routes.
 */
export default defineConfig({
  testDir: "./e2e",
  globalSetup: "./e2e/global-setup.ts",
  workers: 1,
  fullyParallel: false,
  retries: 1,
  // Ingestion can take up to 120 s per note; chat replies stream from free-tier models.
  timeout: 300_000,
  expect: { timeout: 30_000 },
  reporter: [["list"], ["html", { open: "never", outputFolder: "playwright-report" }]],
  outputDir: "test-results",
  use: {
    baseURL: "http://localhost:3000",
    headless: true,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    actionTimeout: 20_000,
    // `next dev` compiles each route on first visit; on this low-RAM machine that has taken over a minute.
    navigationTimeout: 180_000,
  },
  webServer: {
    command: "npm run dev",
    url: "http://localhost:3000",
    reuseExistingServer: true,
    timeout: 600_000,
  },
  projects: [
    // No trace/screenshots here: clerk.signIn passes the password through page.evaluate, which traces record.
    {
      name: "auth",
      testMatch: /auth\.setup\.ts/,
      use: { trace: "off", screenshot: "off", video: "off" },
      // The first visit after `npm run dev` starts compiles /sign-in and /notes from cold: measured at 96 s
      // and 3+ min on this machine, which overran the 5-minute default.
      timeout: 600_000,
    },
    {
      name: "notes",
      testMatch: /notes\.spec\.ts/,
      dependencies: ["auth"],
      teardown: "cleanup",
      use: { ...devices["Desktop Chrome"], storageState: STORAGE_STATE },
    },
    {
      name: "rag",
      testMatch: /rag\.spec\.ts/,
      dependencies: ["notes"],
      // A serial group retry re-runs every chat (doubling free-tier calls) and cannot redo the PPTX
      // deletion test, whose note is gone after the first attempt. Uploads (notes) keep their retry.
      retries: 0,
      use: { ...devices["Desktop Chrome"], storageState: STORAGE_STATE },
    },
    {
      name: "cleanup",
      testMatch: /cleanup\.teardown\.ts/,
      use: { ...devices["Desktop Chrome"], storageState: STORAGE_STATE },
    },
  ],
});
