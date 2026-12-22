import { defineConfig } from "@playwright/test";
import base from "./playwright.config";

/**
 * The same suite against an already-running deployment (production by default): no local server, no
 * Inngest dev check (ingestion runs on Inngest Cloud there). Same single worker, same test account,
 * same teardown. Run: `npx playwright test -c playwright.prod.config.ts`.
 * Every run spends shared free-tier quota (about 40 embeddings and 9 chat replies): run it sparingly.
 */
const baseURL = process.env.E2E_BASE_URL || "https://studyify-mu.vercel.app";
process.env.E2E_BASE_URL = baseURL;

export default defineConfig({
  ...base,
  webServer: undefined,
  outputDir: "test-results/prod",
  reporter: [["list"], ["html", { open: "never", outputFolder: "playwright-report/prod" }]],
  use: { ...base.use, baseURL, navigationTimeout: 60_000 },
});
