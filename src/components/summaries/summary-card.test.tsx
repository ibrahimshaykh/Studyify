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
  it("renders the note name and calls onDownloadPdf/onDownloadCsv/onDelete", () => {
    const onDownloadPdf = vi.fn();
    const onDownloadCsv = vi.fn();
    const onDelete = vi.fn();

    render(
      <SummaryCard
        summary={summary}
        onDownloadPdf={onDownloadPdf}
        onDownloadCsv={onDownloadCsv}
        onDelete={onDelete}
      />
    );

    expect(screen.getByText("Lecture 1")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /pdf/i }));
    expect(onDownloadPdf).toHaveBeenCalledWith(summary);
    fireEvent.click(screen.getByRole("button", { name: /csv/i }));
    expect(onDownloadCsv).toHaveBeenCalledWith(summary);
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
      />
    );
    expect(screen.getByText(/covers the first part/i)).toBeInTheDocument();
  });
});
