import path from "node:path";
import type { Page, Response } from "@playwright/test";
import { apiFromPage, expect, noteRow, readRunState, test, updateRunState, waitForReady } from "./helpers";
import { BLOCKED_URL, FIXTURE_FILES, GENERATED_DIR, WIKI_URL, noteTitleOf, type FixtureKind } from "./paths";

test.describe.configure({ mode: "serial" });

const KINDS = Object.keys(FIXTURE_FILES) as FixtureKind[];
// The app titles a file note with the file name minus its extension (api/notes titleFromName).
const kindByTitle = new Map<string, FixtureKind>(KINDS.map((k) => [noteTitleOf(FIXTURE_FILES[k]), k]));

/** Records every note the app creates (POST /api/notes, /api/notes/url) so the teardown can delete it. */
function recordCreatedNotes(page: Page) {
  page.on("response", async (res: Response) => {
    const url = new URL(res.url());
    // 201 only: a 200 is the URL route's de-duplication handing back an existing note (maybe not ours).
    if (res.request().method() !== "POST" || !/^\/api\/notes(\/url)?$/.test(url.pathname) || res.status() !== 201) return;
    const body = (await res.json().catch(() => null)) as { note?: { _id: string; title: string; sourceType?: string } } | null;
    const note = body?.note;
    if (!note?._id) return;
    updateRunState((s) => {
      const kind = note.sourceType === "url" ? "url" : kindByTitle.get(note.title);
      if (kind) s.notes[kind] = note._id;
      else if (!s.extraNotes.includes(note._id)) s.extraNotes.push(note._id);
    });
  });
}

/**
 * Opens /notes and waits for the page to be interactive. The list's own fetch is the hydration signal:
 * before it lands, React has not attached the dropzone's change handler and setInputFiles does nothing.
 */
async function openNotes(page: Page): Promise<void> {
  const listed = page.waitForResponse((r) => r.url().includes("/api/notes?page=1") && r.request().method() === "GET", {
    timeout: 120_000,
  });
  await page.goto("/notes", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "Notes", exact: true })).toBeVisible();
  await listed;
  // The dropzone needs Clerk's userId for the blob path; without it every file is refused with
  // "Still signing you in." The list fetch can land before Clerk resolves the session.
  await page.waitForFunction(() => !!(window as unknown as { Clerk?: { user?: unknown } }).Clerk?.user, null, {
    timeout: 60_000,
  });
}

test.beforeEach(async ({ page }) => {
  recordCreatedNotes(page);
  await openNotes(page);
});

test("uploads PDF, PPTX, DOCX, TXT, CSV and PNG; every note reaches Ready with chunks", async ({ page }) => {
  if (test.info().retry === 0) {
    // Leftovers of an earlier, interrupted invocation (moved to extraNotes by global setup) are deleted
    // first, so nothing old can stand in for this run's uploads and the URL route's 10-minute
    // de-duplication cannot hand back an old note.
    for (const id of readRunState().extraNotes) {
      const { status } = await apiFromPage(page, "DELETE", `/api/notes/${id}`);
      expect([200, 404], `deleting leftover note ${id}`).toContain(status);
      updateRunState((s) => {
        s.extraNotes = s.extraNotes.filter((x) => x !== id);
        s.deletedNotes = [...new Set([...(s.deletedNotes ?? []), id])];
      });
    }
    expect(readRunState().notes, "no note may be reused on a first attempt").toEqual({});
  }
  // Only a retry of this invocation reuses what its first attempt created (upload and embedding budgets are small).
  const existing = readRunState().notes;
  const toUpload = KINDS.filter((k) => !existing[k]);
  if (toUpload.length) {
    await page.locator("#note-file").setInputFiles(toUpload.map((k) => path.join(GENERATED_DIR, FIXTURE_FILES[k])));
  }
  // Uploads run one at a time; each file leaves the upload list once its note exists. A failed upload stays
  // in the list with an alert.
  const uploads = page.getByRole("list", { name: "Uploads" });
  await expect
    .poll(
      async () => {
        const failed = await uploads.getByRole("alert").allInnerTexts();
        if (failed.length) return `upload failed: ${failed.join(" | ")}`;
        return KINDS.filter((k) => !readRunState().notes[k]).join(",") || "all created";
      },
      { timeout: 180_000, intervals: [1_000] },
    )
    .toBe("all created");
  await expect(uploads).toHaveCount(0);

  const ids = readRunState().notes;
  const started = Date.now();
  const timings: Record<string, string> = {};
  for (const kind of KINDS) {
    const row = noteRow(page, ids[kind]!);
    await expect(row).toContainText(noteTitleOf(FIXTURE_FILES[kind]));
    // 120 s per note (the brief's bound), measured from when this row is first waited on: the six notes
    // ingest one after another, so a shared budget would starve the last ones.
    const chunks = await waitForReady(row, 120_000);
    expect(chunks, `${kind} chunk count`).toBeGreaterThan(0);
    timings[kind] = `${chunks} chunks, ready by ${Math.round((Date.now() - started) / 1000)} s`;
  }
  test.info().annotations.push({ type: "ingestion", description: JSON.stringify(timings) });
});

test("a public web page becomes a Ready note titled after the page", async ({ page }) => {
  await page.getByRole("radio", { name: "Web URL" }).click();
  const input = page.locator("#note-url");
  await input.fill(WIKI_URL);
  const created = page.waitForResponse((r) => r.url().endsWith("/api/notes/url") && r.request().method() === "POST", {
    timeout: 60_000,
  });
  await page.getByRole("button", { name: "Add link" }).click();
  const res = await created;
  // A first attempt must create the note (201); only a retry may get back the one its first attempt made (200).
  if (test.info().retry === 0) expect(res.status(), "POST /api/notes/url on a first attempt").toBe(201);
  else expect(res.status(), "POST /api/notes/url").toBeLessThan(300);
  const { note } = (await res.json()) as { note: { _id: string } };
  // A 200 means the route's 10-minute de-duplication returned the note a previous attempt created: it is
  // this run's, so record it here (the listener only records 201s, which a retry never sees).
  updateRunState((s) => void (s.notes.url = note._id));

  const row = noteRow(page, note._id);
  const started = Date.now();
  const chunks = await waitForReady(row);
  expect(chunks).toBeGreaterThan(0);
  // The row title starts as the hostname and becomes the page's own title once ingested.
  const title = row.getByRole("link").first();
  await expect(title).toHaveText(/Mitochondri/i);
  await expect(title).toHaveAttribute("href", WIKI_URL);
  await expect(title).toHaveAttribute("target", "_blank");
  test.info().annotations.push({
    type: "ingestion",
    description: `url: ${chunks} chunks in ${Math.round((Date.now() - started) / 1000)} s, title "${await title.innerText()}"`,
  });
});

test("a private address is refused with a friendly message and creates no note", async ({ page }) => {
  await page.getByRole("radio", { name: "Web URL" }).click();
  await expect(page.locator("[data-note-id]").first()).toBeVisible();
  const rowsBefore = await page.locator("[data-note-id]").count();
  await page.locator("#note-url").fill(BLOCKED_URL);
  const refused = page.waitForResponse((r) => r.url().endsWith("/api/notes/url") && r.request().method() === "POST", {
    timeout: 60_000,
  });
  await page.getByRole("button", { name: "Add link" }).click();
  const res = await refused;
  expect(res.status()).toBe(400);

  const alert = page.locator("form").getByRole("alert");
  await expect(alert).toHaveText("That address can't be fetched.");
  // Friendly: no IP, stack trace or provider text.
  await expect(alert).not.toContainText(/127\.0\.0\.1|Error:|at \w+ \(/);
  await expect(page.locator("[data-note-id]")).toHaveCount(rowsBefore);
  await expect(page.locator("[data-note-id]").filter({ hasText: "127.0.0.1" })).toHaveCount(0);

  // Still absent after a fresh load from the server.
  await openNotes(page);
  await expect(page.locator("[data-note-id]").first()).toBeVisible();
  await expect(page.locator("[data-note-id]").filter({ hasText: "127.0.0.1" })).toHaveCount(0);
});
