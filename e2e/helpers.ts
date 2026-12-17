import { expect, type Locator, type Page } from "@playwright/test";
import { test as base } from "@playwright/test";
import { setupClerkTestingToken } from "@clerk/testing/playwright";
export { readRunState, retireRecordedNotes, updateRunState, type RunState } from "./run-state";

/** Every page gets the Clerk testing token (bot-protection bypass for the dev instance's Frontend API). */
export const test = base.extend<{ clerkToken: void }>({
  clerkToken: [
    async ({ page }, use) => {
      await setupClerkTestingToken({ page });
      await use();
    },
    { auto: true },
  ],
});
export { expect };

/** The row of one note on /notes. */
export const noteRow = (page: Page, noteId: string): Locator => page.locator(`[data-note-id="${noteId}"]`);

/** Waits until the row reads "Ready · N chunk(s)" and returns N. Fails fast on a failed note. */
export async function waitForReady(row: Locator, timeout = 120_000): Promise<number> {
  let chunks = -1;
  await expect
    .poll(
      async () => {
        const text = (await row.innerText().catch(() => "")).replace(/\s+/g, " ");
        const ready = text.match(/Ready · (\d+) chunks?/);
        if (ready) {
          chunks = Number(ready[1]);
          return "ready";
        }
        if (/Retry/.test(text) || /couldn't|failed|went wrong/i.test(text)) return `failed: ${text}`;
        return "busy";
      },
      { timeout, intervals: [2_000] },
    )
    .toBe("ready");
  return chunks;
}

/** Calls an app API route from inside the signed-in page (the browser keeps the Clerk session fresh). */
export async function apiFromPage(page: Page, method: string, url: string): Promise<{ status: number; body: unknown }> {
  return page.evaluate(
    async ({ method, url }) => {
      const res = await fetch(url, { method });
      const text = await res.text();
      let body: unknown = text;
      try {
        body = JSON.parse(text);
      } catch {
        // keep the text
      }
      return { status: res.status, body };
    },
    { method, url },
  );
}
