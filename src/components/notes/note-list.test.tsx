import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { NoteList, type NoteRow } from "./note-list";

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
