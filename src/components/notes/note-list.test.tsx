import { describe, it, expect, vi, afterEach } from "vitest";
import { act, render, screen, fireEvent, within } from "@testing-library/react";
import { NoteList, isNoteBusy, type NoteRow } from "./note-list";

function note(over: Partial<NoteRow> = {}): NoteRow {
  return {
    _id: "n1",
    title: "Lecture 1",
    fileType: "pdf",
    status: "ready",
    sizeBytes: 2 * 1024 * 1024,
    chunkCount: 12,
    ...over,
  };
}

afterEach(() => vi.restoreAllMocks());

describe("NoteList: embedding limits", () => {
  const TZ = "UTC";
  const LOCALE = "en-US";
  const norm = (s: string | null | undefined) => (s ?? "").replace(/[\u202f\u00a0]/g, " ");
  const NOW = new Date("2026-12-12T15:00:00Z");

  afterEach(() => vi.useRealTimers());

  it("waiting: indexing paused until the local reset time; still counts as busy", () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const waiting = note({ status: "processing", stage: "waiting", resumeAt: "2026-12-12T15:30:00.000Z", chunkCount: 0 });
    const { container } = render(<NoteList notes={[waiting]} onDelete={vi.fn()} timeZone={TZ} locale={LOCALE} />);
    expect(norm(container.textContent)).toContain(
      "Indexing paused \u2014 limit reached. Continues automatically after 3:30 PM.",
    );
    expect(isNoteBusy(waiting)).toBe(true);
    expect(isNoteBusy(note({ status: "ready", stage: "waiting" }))).toBe(true);
  });

  it("failed with EMBEDDING_LIMIT: try again after the local time; Retry enabled only after resumeAt", () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const onRetry = vi.fn();
    const failed = (resumeAt: string) =>
      note({ status: "failed", errorCode: "EMBEDDING_LIMIT", errorMessage: "Indexing limit reached.", resumeAt, chunkCount: 0 });

    const { container, rerender } = render(
      <NoteList notes={[failed("2026-12-13T08:00:00.000Z")]} onDelete={vi.fn()} onRetry={onRetry} timeZone={TZ} locale={LOCALE} />,
    );
    expect(norm(container.textContent)).toContain("Indexing limit reached. Try again after 8:00 AM tomorrow.");
    expect(screen.getByRole("button", { name: "Retry" })).toBeDisabled();

    rerender(<NoteList notes={[failed("2026-12-12T15:01:30.000Z")]} onDelete={vi.fn()} onRetry={onRetry} timeZone={TZ} locale={LOCALE} />);
    act(() => {
      vi.advanceTimersByTime(0);
    });
    expect(screen.getByRole("button", { name: "Retry" })).toBeDisabled();
    act(() => {
      vi.advanceTimersByTime(90_000);
    });
    expect(screen.getByRole("button", { name: "Retry" })).toBeEnabled();
    expect(norm(container.textContent)).toContain("Indexing limit reached. You can try again now.");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledWith("n1");
  });
});

describe("NoteList", () => {
  it("shows the ingestion stage while processing", () => {
    render(
      <NoteList
        notes={[
          note({ _id: "a", status: "processing", stage: "extracting" }),
          note({ _id: "b", status: "processing", stage: "embedding" }),
        ]}
        onDelete={vi.fn()}
      />,
    );
    expect(screen.getByText(/Reading\u2026/)).toBeInTheDocument();
    expect(screen.getByText(/Indexing\u2026/)).toBeInTheDocument();
  });

  it("shows the chunk count when ready", () => {
    render(<NoteList notes={[note()]} onDelete={vi.fn()} />);
    expect(screen.getByText(/Ready \u00b7 12 chunks/)).toBeInTheDocument();
  });

  it("shows the error message and a Retry button when failed", () => {
    const onRetry = vi.fn();
    render(
      <NoteList
        notes={[note({ status: "failed", errorMessage: "We couldn't read this file.", chunkCount: 0 })]}
        onDelete={vi.fn()}
        onRetry={onRetry}
      />,
    );
    expect(screen.getByText("We couldn't read this file.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledWith("n1");
  });

  it("flags a failed re-index on a note that still works", () => {
    render(
      <NoteList
        notes={[note({ status: "ready", errorMessage: "The website took too long to respond." })]}
        onDelete={vi.fn()}
      />,
    );
    expect(screen.getByText(/Last re-index failed/)).toBeInTheDocument();
  });

  it("links a web note's title to its page and shows the hostname as plain text", () => {
    render(
      <NoteList
        notes={[
          note({
            title: "An article",
            fileType: "html",
            sourceType: "url",
            sourceUrl: "https://www.example.com/blog/post",
            sizeBytes: 0,
          }),
        ]}
        onDelete={vi.fn()}
      />,
    );
    expect(screen.getByRole("img", { name: "Web page" })).toBeInTheDocument();
    const link = screen.getByRole("link", { name: "An article" });
    expect(link).toHaveAttribute("href", "https://www.example.com/blog/post");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(screen.getByText("www.example.com")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "www.example.com" })).not.toBeInTheDocument();
    expect(screen.queryByText(/HTML/)).not.toBeInTheDocument();
  });

  it("reads exactly Finishing\u2026 while finalizing", () => {
    render(<NoteList notes={[note({ status: "processing", stage: "finalizing" })]} onDelete={vi.fn()} />);
    expect(screen.getByText("Finishing\u2026")).toBeInTheDocument();
  });

  it("marks a truncated note as partially indexed", () => {
    render(<NoteList notes={[note({ truncated: true })]} onDelete={vi.fn()} />);
    expect(screen.getByText("Ready \u00b7 12 chunks \u00b7 partially indexed")).toBeInTheDocument();
  });

  it("confirms a delete in the row, with focus moving into the confirm", () => {
    const onDelete = vi.fn();
    render(<NoteList notes={[note()]} onDelete={onDelete} />);

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(onDelete).not.toHaveBeenCalled();
    const confirm = screen.getByRole("group", { name: /confirm deleting lecture 1/i });
    expect(confirm).toHaveTextContent("Delete this note?");
    expect(within(confirm).getByRole("button", { name: "Cancel" })).toHaveFocus();

    fireEvent.click(within(confirm).getByRole("button", { name: "Delete" }));
    expect(onDelete).toHaveBeenCalledWith("n1");
    expect(screen.queryByRole("group", { name: /confirm deleting/i })).not.toBeInTheDocument();
  });

  it("cancels with the Cancel button and returns focus to Delete", () => {
    const onDelete = vi.fn();
    render(<NoteList notes={[note()]} onDelete={onDelete} />);
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onDelete).not.toHaveBeenCalled();
    expect(screen.queryByRole("group", { name: /confirm deleting/i })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete" })).toHaveFocus();
  });

  it("cancels with Escape and returns focus to Delete", () => {
    const onDelete = vi.fn();
    render(<NoteList notes={[note()]} onDelete={onDelete} />);
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    fireEvent.keyDown(screen.getByRole("button", { name: "Cancel" }), { key: "Escape" });
    expect(onDelete).not.toHaveBeenCalled();
    expect(screen.queryByRole("group", { name: /confirm deleting/i })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete" })).toHaveFocus();
  });

  it("highlights the focused note", () => {
    render(<NoteList notes={[note({ _id: "a" }), note({ _id: "b", title: "Other" })]} onDelete={vi.fn()} focusId="b" />);
    const rows = document.querySelectorAll("[data-note-id]");
    expect(rows[0]).not.toHaveAttribute("aria-current");
    expect(rows[1]).toHaveAttribute("aria-current", "true");
  });
});

// Production, 2026-12-20: Inngest Cloud wasn't synced after a deploy and uploads sat on "Queued…"
// forever with no way out but deleting them.
describe("NoteList: a note stuck in the queue", () => {
  const NOW = new Date("2026-12-20T10:00:00Z");
  const queued = (minutesAgo: number) =>
    note({ status: "processing", stage: "queued", chunkCount: 0, updatedAt: new Date(NOW.getTime() - minutesAgo * 60_000).toISOString() });

  afterEach(() => vi.useRealTimers());

  it("a recently queued note reads Queued and offers no Retry", () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const { container } = render(<NoteList notes={[queued(2)]} onDelete={vi.fn()} onRetry={vi.fn()} />);
    expect(container.textContent).toContain("Queued…");
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });

  it("after 15 minutes in the queue it says so and offers Retry", () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const onRetry = vi.fn();
    const { container } = render(<NoteList notes={[queued(16)]} onDelete={vi.fn()} onRetry={onRetry} />);
    expect(container.textContent).toContain("Still waiting to start. Try again.");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledWith("n1");
  });

  it("the status line turns stuck on its own once the 15 minutes pass", () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const { container } = render(<NoteList notes={[queued(14)]} onDelete={vi.fn()} onRetry={vi.fn()} />);
    expect(container.textContent).toContain("Queued…");
    act(() => {
      vi.advanceTimersByTime(61_000);
    });
    expect(container.textContent).toContain("Still waiting to start. Try again.");
  });

  it("a note a run has moved past the queue is never offered Retry", () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const extracting = note({ ...queued(60), stage: "extracting" });
    render(<NoteList notes={[extracting]} onDelete={vi.fn()} onRetry={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });
});
