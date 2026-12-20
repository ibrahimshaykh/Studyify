import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { SummaryCard } from "./summary-card";

const summary = {
  _id: "1",
  noteId: "note1",
  noteName: "Lecture 1",
  content: "## Overview\nAn overview.",
  updatedAt: "2026-01-01T00:00:00.000Z",
  truncated: false,
};

describe("SummaryCard", () => {
  it("renders the note name and calls onDownloadPdf/onDownloadCsv/onDelete/onRegenerate", () => {
    const onDownloadPdf = vi.fn();
    const onDownloadCsv = vi.fn();
    const onDelete = vi.fn();
    const onRegenerate = vi.fn();

    render(
      <SummaryCard
        summary={summary}
        onDownloadPdf={onDownloadPdf}
        onDownloadCsv={onDownloadCsv}
        onDelete={onDelete}
        onRegenerate={onRegenerate}
      />
    );

    expect(screen.getByText("Lecture 1")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /pdf/i }));
    expect(onDownloadPdf).toHaveBeenCalledWith(summary);
    fireEvent.click(screen.getByRole("button", { name: /csv/i }));
    expect(onDownloadCsv).toHaveBeenCalledWith(summary);
    fireEvent.click(screen.getByRole("button", { name: /regenerate/i }));
    expect(onRegenerate).toHaveBeenCalledWith("note1");
    fireEvent.click(screen.getByRole("button", { name: /delete/i }));
    expect(onDelete).toHaveBeenCalledWith("1");
  });

  it("shows a truncated notice when the summary covers only part of a long note", () => {
    render(
      <SummaryCard
        summary={{ ...summary, truncated: true }}
        onDownloadPdf={vi.fn()}
        onDownloadCsv={vi.fn()}
        onDelete={vi.fn()}
        onRegenerate={vi.fn()}
      />
    );
    expect(screen.getByText(/covers the first part/i)).toBeInTheDocument();
  });

  it("disables the regenerate button and shows loading text while regenerating", () => {
    render(
      <SummaryCard
        summary={summary}
        onDownloadPdf={vi.fn()}
        onDownloadCsv={vi.fn()}
        onDelete={vi.fn()}
        onRegenerate={vi.fn()}
        isRegenerating
      />
    );
    const button = screen.getByRole("button", { name: /regenerating/i });
    expect(button).toBeDisabled();
  });

  it("shows a Show more toggle for long content and expands/collapses the full text", () => {
    const longContent = "Sentence number here. ".repeat(20); // > 200 chars
    render(
      <SummaryCard
        summary={{ ...summary, content: longContent }}
        onDownloadPdf={vi.fn()}
        onDownloadCsv={vi.fn()}
        onDelete={vi.fn()}
        onRegenerate={vi.fn()}
      />
    );

    const toggle = screen.getByRole("button", { name: /show more/i });
    const clampBox = screen.getByText((content) => content.includes(longContent.trim())).closest("div")!;
    expect(clampBox.className).toContain("line-clamp-3");

    fireEvent.click(toggle);
    expect(screen.getByRole("button", { name: /show less/i })).toBeInTheDocument();
    expect(clampBox.className).not.toContain("line-clamp-3");

    fireEvent.click(screen.getByRole("button", { name: /show less/i }));
    expect(screen.getByRole("button", { name: /show more/i })).toBeInTheDocument();
  });

  it("does not render a Show more toggle for short content", () => {
    render(
      <SummaryCard
        summary={summary}
        onDownloadPdf={vi.fn()}
        onDownloadCsv={vi.fn()}
        onDelete={vi.fn()}
        onRegenerate={vi.fn()}
      />
    );
    expect(screen.queryByRole("button", { name: /show more/i })).not.toBeInTheDocument();
  });

  it("renders the summary's Markdown, not raw syntax", () => {
    render(
      <SummaryCard
        summary={summary}
        onDownloadPdf={vi.fn()}
        onDownloadCsv={vi.fn()}
        onDelete={vi.fn()}
        onRegenerate={vi.fn()}
      />
    );
    expect(screen.getByRole("heading", { level: 2, name: "Overview" })).toBeInTheDocument();
    expect(screen.queryByText(/##/)).not.toBeInTheDocument();
  });
});
