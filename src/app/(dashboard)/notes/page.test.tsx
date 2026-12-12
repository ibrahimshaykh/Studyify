import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";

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

beforeEach(() => {
  vi.useFakeTimers();
  clearCache();
  search = "";
  fetchMock = vi.fn();
  global.fetch = fetchMock as never;
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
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
    expect(screen.getByText(/Indexing…/)).toBeInTheDocument();
    expect(listCalls()).toHaveLength(1);

    await flush(2500);
    expect(listCalls()).toHaveLength(2);
    expect(screen.getByText(/Ready · 3 chunks/)).toBeInTheDocument();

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

  it("keeps the row and explains when a delete fails", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (init?.method === "DELETE") return reply(false, { error: { code: "X", message: "nope" } });
      return reply(true, { notes: [row("a")], page: 1, hasMore: false });
    });
    render(<NotesPage />);
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await flush();
    expect(fetchMock).toHaveBeenCalledWith("/api/notes/a", { method: "DELETE" });
    expect(screen.getByText("Note a")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(/couldn't delete/i);
  });

  it("removes the row when the delete succeeds", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => {
      if (init?.method === "DELETE") return reply(true, { message: "Note deleted." });
      return reply(true, { notes: [row("a")], page: 1, hasMore: false });
    });
    render(<NotesPage />);
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await flush();
    expect(screen.queryByText("Note a")).not.toBeInTheDocument();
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
    expect(screen.getByText(/Queued…/)).toBeInTheDocument();
    await flush(2500);
    expect(listCalls()).toHaveLength(2);
    expect(screen.getByText(/Reading…/)).toBeInTheDocument();
  });
});
