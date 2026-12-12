import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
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
    expect(screen.getByText(/Reading…/)).toBeInTheDocument();
    expect(screen.getByText(/Indexing…/)).toBeInTheDocument();
  });

  it("shows the chunk count when ready", () => {
    render(<NoteList notes={[note()]} onDelete={vi.fn()} />);
    expect(screen.getByText(/Ready · 12 chunks/)).toBeInTheDocument();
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

  it("shows a link icon and the hostname for web notes", () => {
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
    const link = screen.getByRole("link", { name: /www\.example\.com/ });
    expect(link).toHaveAttribute("href", "https://www.example.com/blog/post");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(screen.queryByText(/HTML/)).not.toBeInTheDocument();
  });

  it("asks before deleting", () => {
    const onDelete = vi.fn();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    render(<NoteList notes={[note()]} onDelete={onDelete} />);

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("Lecture 1"));
    expect(onDelete).not.toHaveBeenCalled();

    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(onDelete).toHaveBeenCalledWith("n1");
  });

  it("highlights the focused note", () => {
    render(<NoteList notes={[note({ _id: "a" }), note({ _id: "b", title: "Other" })]} onDelete={vi.fn()} focusId="b" />);
    const rows = document.querySelectorAll("[data-note-id]");
    expect(rows[0]).not.toHaveAttribute("aria-current");
    expect(rows[1]).toHaveAttribute("aria-current", "true");
  });
});
