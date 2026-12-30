import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type { Citation } from "@/lib/rag/types";
import { CitationText, SourcesRow, citationHref } from "./citation-badges";
import { SourceViewerProvider } from "./source-viewer-context";

const NOTE = "507f1f77bcf86cd799439012";
const fileCite: Citation = { id: "S1", noteId: NOTE, sourceName: "Biology", locLabel: "p. 4", snippet: "Mitosis...", score: 0.9 };
const urlCite: Citation = {
  id: "S2",
  noteId: "507f1f77bcf86cd799439013",
  sourceName: "Cell article",
  sourceUrl: "https://example.com/cells",
  locLabel: "\u00a7 Division",
  snippet: "Cells divide...",
  score: 0.8,
};

describe("citationHref", () => {
  it("links URL sources to the page and file sources to the note", () => {
    expect(citationHref(urlCite)).toEqual({ href: "https://example.com/cells", external: true });
    expect(citationHref(fileCite)).toEqual({ href: `/notes?focus=${NOTE}`, external: false });
  });

  it("never links a non-http(s) source URL (falls back to the note)", () => {
    expect(citationHref({ ...urlCite, sourceUrl: "javascript:alert(1)" })).toEqual({ href: `/notes?focus=${urlCite.noteId}`, external: false });
  });
});

describe("CitationText", () => {
  it("renders [S1] as a badge linked to the file citation's note", () => {
    render(<CitationText text="Mitosis splits the nucleus [S1]." citations={[fileCite]} />);
    const badge = screen.getByRole("link", { name: /S1/ });
    expect(badge).toHaveAttribute("href", `/notes?focus=${NOTE}`);
    expect(badge).not.toHaveAttribute("target");
    expect(screen.queryByText(/\[S1\]/)).not.toBeInTheDocument();
  });

  it("renders a URL citation badge opening in a new tab with noopener noreferrer", () => {
    render(<CitationText text="See [S2]." citations={[fileCite, urlCite]} />);
    const badge = screen.getByRole("link", { name: /S2/ });
    expect(badge).toHaveAttribute("href", "https://example.com/cells");
    expect(badge).toHaveAttribute("target", "_blank");
    expect(badge).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("leaves unknown ids and non-strict forms as plain text", () => {
    const { container } = render(
      <CitationText text="Known [S1], unknown [S9], loose [s1] and [S 1] and [S1a]." citations={[fileCite]} />,
    );
    expect(screen.getAllByRole("link")).toHaveLength(1);
    expect(container).toHaveTextContent("unknown [S9], loose [s1] and [S 1] and [S1a].");
  });

  it("renders every occurrence, including adjacent badges", () => {
    render(<CitationText text="A [S1][S2] B [S1]" citations={[fileCite, urlCite]} />);
    expect(screen.getAllByRole("link", { name: /S1/ })).toHaveLength(2);
    expect(screen.getAllByRole("link", { name: /S2/ })).toHaveLength(1);
  });
});

describe("with a source viewer", () => {
  const docxCite: Citation = { ...fileCite, id: "S3", sourceName: "Essay", locLabel: "Intro" };
  const viewer = (ui: React.ReactNode) => {
    const onOpen = vi.fn();
    render(<SourceViewerProvider onOpen={onOpen}>{ui}</SourceViewerProvider>);
    return onOpen;
  };

  it("a PDF citation badge is a button that opens the viewer with the citation and the button", () => {
    const onOpen = viewer(<CitationText text="Mitosis [S1]." citations={[fileCite]} />);
    const button = screen.getByRole("button", { name: /^Source S1/ });
    fireEvent.click(button);
    expect(onOpen).toHaveBeenCalledWith(fileCite, button);
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("non-PDF and URL citations keep their links", () => {
    viewer(<CitationText text="A [S2] B [S3]" citations={[urlCite, docxCite]} />);
    expect(screen.getByRole("link", { name: /S2/ })).toHaveAttribute("href", "https://example.com/cells");
    expect(screen.getByRole("link", { name: /S3/ })).toHaveAttribute("href", `/notes?focus=${NOTE}`);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("SourcesRow entries for PDFs are buttons too", () => {
    const onOpen = viewer(<SourcesRow citations={[fileCite, urlCite]} />);
    fireEvent.click(screen.getByRole("button", { name: "Biology · p. 4" }));
    expect(onOpen).toHaveBeenCalledWith(fileCite, expect.any(HTMLButtonElement));
    expect(screen.getByRole("link", { name: /Cell article/ })).toBeInTheDocument();
  });

  it("without a provider a PDF citation still links to the note", () => {
    render(<CitationText text="Mitosis [S1]." citations={[fileCite]} />);
    expect(screen.getByRole("link", { name: /S1/ })).toHaveAttribute("href", `/notes?focus=${NOTE}`);
  });
});

describe("SourcesRow", () => {
  it("lists sourceName \u00b7 locLabel, deduped by note + location", () => {
    const dup: Citation = { ...fileCite, id: "S3", snippet: "other chunk" };
    const otherPage: Citation = { ...fileCite, id: "S4", locLabel: "p. 7" };
    render(<SourcesRow citations={[fileCite, urlCite, dup, otherPage]} />);
    const list = screen.getByRole("list", { name: "Sources" });
    const items = Array.from(list.querySelectorAll("li")).map((li) => li.textContent);
    expect(items).toEqual(["Biology \u00b7 p. 4", "Cell article \u00b7 \u00a7 Division", "Biology \u00b7 p. 7"]);
    const urlLink = screen.getByRole("link", { name: /Cell article/ });
    expect(urlLink).toHaveAttribute("target", "_blank");
    expect(urlLink).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("shows only the source name when the location label is empty, and nothing without citations", () => {
    const { rerender } = render(<SourcesRow citations={[{ ...fileCite, locLabel: "" }]} />);
    expect(screen.getByRole("list", { name: "Sources" })).toHaveTextContent(/^Biology$/);
    rerender(<SourcesRow citations={[]} />);
    expect(screen.queryByRole("list", { name: "Sources" })).not.toBeInTheDocument();
  });
});
