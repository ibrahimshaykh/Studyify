import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, act, within } from "@testing-library/react";

let search = "";
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(search),
}));
vi.mock("@clerk/nextjs", () => ({ useAuth: () => ({ userId: "user_1" }) }));
vi.mock("@vercel/blob/client", () => ({ upload: vi.fn() }));

import { clearCache } from "@/lib/client-cache";
import NotesPage from "./page";

type Row = Record<string, unknown>;
function row(id: string, over: Row = {}): Row {
  return { _id: id, title: `Note ${id}`, fileType: "pdf", status: "ready", sizeBytes: 1024, chunkCount: 3, ...over };
}
function reply(ok: boolean, body: unknown, status = ok ? 200 : 500) {
  return { ok, status, json: async () => body };
}

let fetchMock: ReturnType<typeof vi.fn>;
const listCalls = () => fetchMock.mock.calls.filter(([u]) => String(u).startsWith("/api/notes?"));

async function flush(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

/** Clicks the row's Delete for `title`, then the in-row confirm. */
async function confirmDelete(title = "Note a") {
  const rowEl = screen.getByText(title).closest("[data-note-id]") as HTMLElement;
  fireEvent.click(within(rowEl).getByRole("button", { name: "Delete" }));
  const group = within(rowEl).getByRole("group", { name: /confirm deleting/i });
  fireEvent.click(within(group).getByRole("button", { name: "Delete" }));
  await flush();
}

beforeEach(() => {
  vi.useFakeTimers();
  clearCache();
  search = "";
  fetchMock = vi.fn();
  global.fetch = fetchMock as never;
});
afterEach(() => {
  vi.useRealTimers();
});

describe("NotesPage", () => {
  it("loads the first page and fetches page 2 on Load more", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url === "/api/notes?page=1&limit=20") return reply(true, { notes: [row("a")], page: 1, hasMore: true });
      if (url === "/api/notes?page=2&limit=20") return reply(true, { notes: [row("b")], page: 2, hasMore: false });
      throw new Error(`unexpected ${url}`);
    });
    render(<NotesPage />);
    await flush();
    expect(screen.getByText("Note a")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    await flush();
    expect(screen.getByText("Note a")).toBeInTheDocument();
    expect(screen.getByText("Note b")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Load more" })).not.toBeInTheDocument();
  });

  it("polls while a note is processing and stops once nothing is busy", async () => {
    let n = 0;
    fetchMock.mockImplementation(async () => {
      n += 1;
      const status = n === 1 ? { status: "processing", stage: "embedding" } : { status: "ready" };
      return reply(true, { notes: [row("a", status)], page: 1, hasMore: false });
    });
    render(<NotesPage />);
    await flush();
    expect(screen.getByText(/Indexing\u2026/)).toBeInTheDocument();
    expect(listCalls()).toHaveLength(1);

    await flush(2500);
    expect(listCalls()).toHaveLength(2);
    expect(screen.getByText(/Ready \u00b7 3 chunks/)).toBeInTheDocument();

    await flush(20000);
    expect(listCalls()).toHaveLength(2);
  });

  it("keeps polling a ready note that is being re-indexed, but not a failed one", async () => {
    fetchMock.mockResolvedValue(
      reply(true, {
        notes: [row("a", { status: "ready", stage: "reindexing" }), row("b", { status: "failed", stage: "embedding" })],
        page: 1,
        hasMore: false,
      }),
    );
    render(<NotesPage />);
    await flush();
    await flush(2500);
    expect(listCalls()).toHaveLength(2);

    fetchMock.mockResolvedValue(
      reply(true, { notes: [row("a"), row("b", { status: "failed", stage: "embedding" })], page: 1, hasMore: false }),
    );
    await flush(2500);
    expect(listCalls()).toHaveLength(3);
    await flush(20000);
    expect(listCalls()).toHaveLength(3);
  });

  it("backs off after a failed poll", async () => {
    let n = 0;
    fetchMock.mockImplementation(async () => {
      n += 1;
      if (n === 2) return reply(false, { error: { code: "X", message: "down" } });
      return reply(true, { notes: [row("a", { status: "processing", stage: "queued" })], page: 1, hasMore: false });
    });
    render(<NotesPage />);
    await flush();
    await flush(2500);
    expect(listCalls()).toHaveLength(2);
    await flush(2500);
    expect(listCalls()).toHaveLength(2);
    await flush(2500);
    expect(listCalls()).toHaveLength(3);
  });

  describe("polling notes that wait on the embedding limit", () => {
    let visibility: DocumentVisibilityState = "visible";
    beforeEach(() => {
      visibility = "visible";
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
      vi.setSystemTime(new Date("2026-12-12T15:00:00Z"));
    });
    afterEach(() => {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
    });
    const waiting = (id: string, resumeAt: string) => row(id, { status: "processing", stage: "waiting", resumeAt, chunkCount: 0 });
    const list = (...notes: Row[]) => reply(true, { notes, page: 1, hasMore: false });

    it("all busy notes waiting: next poll 2 s after the earliest resumeAt", async () => {
      fetchMock.mockResolvedValue(list(waiting("a", "2026-12-12T15:00:10.000Z"), waiting("b", "2026-12-12T15:05:00.000Z")));
      render(<NotesPage />);
      await flush();
      expect(listCalls()).toHaveLength(1);
      await flush(2500);
      expect(listCalls()).toHaveLength(1); // not the 2.5 s active cadence
      await flush(9400); // t = 11.9 s
      expect(listCalls()).toHaveLength(1);
      await flush(200); // t = 12.1 s: resumeAt + 2 s
      expect(listCalls()).toHaveLength(2);
    });

    it("waiting far ahead: at most 60 s between polls", async () => {
      fetchMock.mockResolvedValue(list(waiting("a", "2026-12-12T21:00:00.000Z")));
      render(<NotesPage />);
      await flush();
      await flush(59_000);
      expect(listCalls()).toHaveLength(1);
      await flush(1_000);
      expect(listCalls()).toHaveLength(2);
      await flush(60_000);
      expect(listCalls()).toHaveLength(3);
    });

    it("any note actively processing keeps the 2.5 s cadence", async () => {
      fetchMock.mockResolvedValue(
        list(waiting("a", "2026-12-12T21:00:00.000Z"), row("b", { status: "processing", stage: "embedding" })),
      );
      render(<NotesPage />);
      await flush();
      await flush(2500);
      expect(listCalls()).toHaveLength(2);
    });

    it("pauses while the tab is hidden and resumes when it is visible again", async () => {
      fetchMock.mockResolvedValue(list(row("a", { status: "processing", stage: "embedding" })));
      render(<NotesPage />);
      await flush();
      visibility = "hidden";
      document.dispatchEvent(new Event("visibilitychange"));
      await flush(30_000);
      expect(listCalls()).toHaveLength(1);

      visibility = "visible";
      document.dispatchEvent(new Event("visibilitychange"));
      await flush(2500);
      expect(listCalls()).toHaveLength(2);
      await flush(2500);
      expect(listCalls()).toHaveLength(3);
    });
  });

  it("keeps the row and explains when a delete fails", async () => {
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (init?.method === "DELETE") return reply(false, { error: { code: "X", message: "nope" } });
      return reply(true, { notes: [row("a")], page: 1, hasMore: false });
    });
    render(<NotesPage />);
    await flush();
    await confirmDelete();
    expect(fetchMock).toHaveBeenCalledWith("/api/notes/a", { method: "DELETE" });
    expect(screen.getByText("Note a")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(/couldn't delete/i);
  });

  it("removes the row when the delete succeeds", async () => {
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => {
      if (init?.method === "DELETE") return reply(true, { message: "Note deleted." });
      return reply(true, { notes: [row("a")], page: 1, hasMore: false });
    });
    render(<NotesPage />);
    await flush();
    await confirmDelete();
    expect(screen.queryByText("Note a")).not.toBeInTheDocument();
  });

  it("treats a 404 on delete as already deleted", async () => {
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => {
      if (init?.method === "DELETE") return reply(false, { error: { code: "NOT_FOUND", message: "Note not found." } }, 404);
      return reply(true, { notes: [row("a")], page: 1, hasMore: false });
    });
    render(<NotesPage />);
    await flush();
    await confirmDelete();
    expect(screen.queryByText("Note a")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("switches between file upload and the web URL form, which sits outside the dropzone label", async () => {
    fetchMock.mockResolvedValue(reply(true, { notes: [], page: 1, hasMore: false }));
    render(<NotesPage />);
    await flush();
    expect(screen.getByLabelText(/upload a note/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/web address/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("radio", { name: "Web URL" }));
    const input = screen.getByLabelText(/web address/i);
    expect(input.closest("label")).toBeNull();
    expect(screen.queryByLabelText(/upload a note/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("radio", { name: "File" }));
    expect(screen.getByLabelText(/upload a note/i)).toBeInTheDocument();
  });

  it("highlights the note named in ?focus", async () => {
    search = "focus=b";
    fetchMock.mockResolvedValue(reply(true, { notes: [row("a"), row("b")], page: 1, hasMore: false }));
    render(<NotesPage />);
    await flush();
    expect(document.querySelector('[data-note-id="b"]')).toHaveAttribute("aria-current", "true");
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("loads more pages until the ?focus note is found", async () => {
    search = "focus=p3";
    fetchMock.mockImplementation(async (url: string) => {
      const page = Number(new URL(url, "http://x").searchParams.get("page"));
      return reply(true, { notes: [row(`p${page}`)], page, hasMore: page < 5 });
    });
    render(<NotesPage />);
    for (let i = 0; i < 5; i++) await flush();
    expect(document.querySelector('[data-note-id="p3"]')).toHaveAttribute("aria-current", "true");
    expect(listCalls().map(([u]) => u)).toEqual([
      "/api/notes?page=1&limit=20",
      "/api/notes?page=2&limit=20",
      "/api/notes?page=3&limit=20",
    ]);
  });

  it("says so when the ?focus note isn't on any page", async () => {
    search = "focus=zzz";
    fetchMock.mockImplementation(async (url: string) => {
      const page = Number(new URL(url, "http://x").searchParams.get("page"));
      return reply(true, { notes: [row(`p${page}`)], page, hasMore: page < 2 });
    });
    render(<NotesPage />);
    for (let i = 0; i < 4; i++) await flush();
    expect(listCalls()).toHaveLength(2);
    expect(screen.getByRole("status")).toHaveTextContent("That note couldn't be found.");
  });

  it("stops looking for the ?focus note after 10 pages", async () => {
    search = "focus=zzz";
    fetchMock.mockImplementation(async (url: string) => {
      const page = Number(new URL(url, "http://x").searchParams.get("page"));
      return reply(true, { notes: [row(`p${page}`)], page, hasMore: true });
    });
    render(<NotesPage />);
    for (let i = 0; i < 15; i++) await flush();
    expect(listCalls()).toHaveLength(10);
    expect(screen.getByRole("status")).toHaveTextContent("That note couldn't be found.");
  });

  it("stops looking for the ?focus note when a page fails", async () => {
    search = "focus=zzz";
    fetchMock.mockImplementation(async (url: string) => {
      const page = Number(new URL(url, "http://x").searchParams.get("page"));
      if (page === 2) return reply(false, { error: { code: "X", message: "down" } });
      return reply(true, { notes: [row(`p${page}`)], page, hasMore: true });
    });
    render(<NotesPage />);
    for (let i = 0; i < 4; i++) await flush();
    expect(listCalls()).toHaveLength(2);
    expect(screen.getByRole("status")).toHaveTextContent("That note couldn't be found.");
  });

  it("shows indexing paused by the embedding limit, and a daily-limit failure with Retry held until resumeAt", async () => {
    vi.setSystemTime(new Date("2026-12-12T15:00:00Z"));
    fetchMock.mockImplementation(async () =>
      reply(true, {
        notes: [
          row("w", { status: "processing", stage: "waiting", resumeAt: "2026-12-12T15:01:00.000Z", chunkCount: 0 }),
          row("d", {
            status: "failed",
            errorCode: "EMBEDDING_LIMIT",
            errorMessage: "Indexing limit reached.",
            resumeAt: "2026-12-12T15:02:00.000Z",
            chunkCount: 0,
          }),
        ],
        page: 1,
        hasMore: false,
      }),
    );
    render(<NotesPage />);
    await flush();
    expect(screen.getByText(/^Indexing paused \u2014 limit reached\. Continues automatically after .+\.$/)).toBeInTheDocument();
    expect(screen.getByText(/^Indexing limit reached\. Try again after .+\.$/)).toBeInTheDocument();
    const retry = within(screen.getByText("Note d").closest("[data-note-id]") as HTMLElement).getByRole("button", { name: "Retry" });
    expect(retry).toBeDisabled();
    await flush(120_000);
    expect(retry).toBeEnabled();
  });

  it("starts polling again after a retry", async () => {
    let retried = false;
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === "/api/notes/a/retry" && init?.method === "POST") {
        retried = true;
        return reply(true, { note: row("a", { status: "processing", stage: "queued", errorMessage: undefined }) });
      }
      const a = retried
        ? row("a", { status: "processing", stage: "extracting" })
        : row("a", { status: "failed", errorMessage: "We couldn't read this file.", chunkCount: 0 });
      return reply(true, { notes: [a], page: 1, hasMore: false });
    });
    render(<NotesPage />);
    await flush();
    await flush(5000);
    expect(listCalls()).toHaveLength(1);

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await flush();
    expect(screen.getByText(/Queued\u2026/)).toBeInTheDocument();
    await flush(2500);
    expect(listCalls()).toHaveLength(2);
    expect(screen.getByText(/Reading\u2026/)).toBeInTheDocument();
  });

  describe("a poll that was in flight during a local change", () => {
    function deferred<T>() {
      let resolve!: (v: T) => void;
      const promise = new Promise<T>((r) => (resolve = r));
      return { promise, resolve };
    }

    it("doesn't drop a note added meanwhile", async () => {
      const slow = deferred<ReturnType<typeof reply>>();
      let n = 0;
      fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
        if (url === "/api/notes/url" && init?.method === "POST")
          return reply(true, { note: row("u", { status: "processing", stage: "queued" }) }, 201);
        n += 1;
        if (n === 2) return slow.promise;
        return reply(true, { notes: [row("a", { status: "processing", stage: "embedding" })], page: 1, hasMore: false });
      });
      render(<NotesPage />);
      await flush();
      await flush(2500);
      expect(listCalls()).toHaveLength(2);

      fireEvent.click(screen.getByRole("radio", { name: "Web URL" }));
      fireEvent.change(screen.getByLabelText(/web address/i), { target: { value: "https://example.com" } });
      fireEvent.click(screen.getByRole("button", { name: /add link/i }));
      await flush();
      expect(screen.getByText("Note u")).toBeInTheDocument();

      slow.resolve(reply(true, { notes: [row("a", { status: "processing", stage: "embedding" })], page: 1, hasMore: false }));
      await flush();
      expect(screen.getByText("Note u")).toBeInTheDocument();

      await flush(2500);
      expect(listCalls()).toHaveLength(3);
    });

    it("doesn't bring back a note deleted meanwhile", async () => {
      const slow = deferred<ReturnType<typeof reply>>();
      let n = 0;
      const both = () => [row("a", { status: "processing", stage: "embedding" }), row("b")];
      fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => {
        if (init?.method === "DELETE") return reply(true, { message: "Note deleted." });
        n += 1;
        if (n === 2) return slow.promise;
        return reply(true, { notes: n === 1 ? both() : [both()[0]], page: 1, hasMore: false });
      });
      render(<NotesPage />);
      await flush();
      await flush(2500);
      expect(listCalls()).toHaveLength(2);

      await confirmDelete("Note b");
      expect(screen.queryByText("Note b")).not.toBeInTheDocument();

      slow.resolve(reply(true, { notes: both(), page: 1, hasMore: false }));
      await flush();
      expect(screen.queryByText("Note b")).not.toBeInTheDocument();
      await flush(2500);
      expect(listCalls()).toHaveLength(3);
    });

    it("doesn't flip a retried note back to failed, and keeps polling", async () => {
      const slow = deferred<ReturnType<typeof reply>>();
      let n = 0;
      const failed = row("f", { status: "failed", errorMessage: "We couldn't read this file.", chunkCount: 0 });
      const busyA = row("a", { status: "processing", stage: "embedding" });
      fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
        if (url === "/api/notes/f/retry" && init?.method === "POST")
          return reply(true, { note: row("f", { status: "processing", stage: "queued", chunkCount: 0 }) });
        n += 1;
        if (n === 2) return slow.promise;
        if (n === 1) return reply(true, { notes: [busyA, failed], page: 1, hasMore: false });
        return reply(true, { notes: [row("a"), row("f", { status: "processing", stage: "extracting" })], page: 1, hasMore: false });
      });
      render(<NotesPage />);
      await flush();
      await flush(2500);
      expect(listCalls()).toHaveLength(2);

      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
      await flush();
      expect(screen.getByText(/Queued\u2026/)).toBeInTheDocument();

      // The stale poll says "a ready, f failed": applying it would also stop polling.
      slow.resolve(reply(true, { notes: [row("a"), failed], page: 1, hasMore: false }));
      await flush();
      expect(screen.getByText(/Queued\u2026/)).toBeInTheDocument();
      expect(screen.queryByText("We couldn't read this file.")).not.toBeInTheDocument();

      await flush(2500);
      expect(listCalls()).toHaveLength(3);
      expect(screen.getByText(/Reading\u2026/)).toBeInTheDocument();
    });
  });
});
