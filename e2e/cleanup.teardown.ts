import { apiFromPage, expect, readRunState, test, updateRunState } from "./helpers";
import { FIXTURE_TITLES } from "./paths";

const TITLES = new Set<string>(FIXTURE_TITLES);

type ListedNote = { _id: string; title: string; userId?: string };

/** Deletes everything this run created, through the app's own routes (the notes route also removes the blob). */
test("delete the notes and conversations the run created", async ({ page }) => {
  await page.goto("/notes", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "Notes", exact: true })).toBeVisible();

  const state = readRunState();
  const ids = new Set<string>([...Object.values(state.notes).filter((x): x is string => !!x), ...state.extraNotes]);

  // Also sweep this suite's own `e2e-` fixture titles, in case a response was missed (e.g. a crashed attempt).
  // Nothing else is touched: the same account may hold notes someone else created (a URL note is only
  // deleted when this run's POST created it).
  for (let p = 1; p <= 10; p++) {
    const { status, body } = await apiFromPage(page, "GET", `/api/notes?page=${p}&limit=50`);
    expect(status).toBe(200);
    const list = body as { notes: ListedNote[]; hasMore: boolean };
    for (const n of list.notes) {
      if (TITLES.has(n.title)) ids.add(n._id);
      if (n.userId) updateRunState((s) => void (s.userId = n.userId));
    }
    if (!list.hasMore) break;
  }

  const failures: string[] = [];
  for (const id of ids) {
    const { status } = await apiFromPage(page, "DELETE", `/api/notes/${id}`);
    if (status === 200 || status === 404) {
      updateRunState((s) => {
        for (const k of Object.keys(s.notes) as (keyof typeof s.notes)[]) if (s.notes[k] === id) delete s.notes[k];
        s.extraNotes = s.extraNotes.filter((x) => x !== id);
        s.deletedNotes = [...new Set([...(s.deletedNotes ?? []), id])];
      });
    } else failures.push(`note ${id}: ${status}`);
  }
  for (const id of state.conversations) {
    const { status } = await apiFromPage(page, "DELETE", `/api/chat/conversations/${id}`);
    if (status === 200 || status === 404) updateRunState((s) => void (s.conversations = s.conversations.filter((x) => x !== id)));
    else failures.push(`conversation ${id}: ${status}`);
  }
  expect(failures).toEqual([]);
});
