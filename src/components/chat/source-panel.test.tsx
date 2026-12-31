import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Citation } from "@/lib/rag/types";
import type { PassageResponse } from "@/lib/chat/pdf-citation";
import type { PdfDoc } from "@/lib/pdf/load-pdf";

const loadPdf = vi.fn();
vi.mock("@/lib/pdf/load-pdf", () => ({ loadPdf: (url: string) => loadPdf(url) }));

import SourcePanel from "./source-panel";

const NOTE = "507f1f77bcf86cd799439012";
const CHUNK = "507f1f77bcf86cd799439099";
const URL_ = "https://blob.vercel-storage.com/notes/bio.pdf";
const cite: Citation = {
  id: "S1",
  noteId: NOTE,
  sourceName: "Biology.pdf",
  locLabel: "p. 2",
  snippet: "Mitosis splits the nucleus…",
  score: 0.9,
  chunkId: CHUNK,
  page: { start: 2, end: 2 },
};

/** A fake PDF: each page's text layer gets one span per item. */
function fakeDoc(pages: Record<number, string[]>, numPages = Object.keys(pages).length): PdfDoc & { renderPage: ReturnType<typeof vi.fn> } {
  return {
    numPages,
    pageAspectRatios: Array.from({ length: numPages }, () => 1.3),
    renderPage: vi.fn(async (n: number, _canvas: HTMLCanvasElement, layer: HTMLElement) => {
      const items = pages[n] ?? [];
      const spans = items.map((text) => {
        const span = document.createElement("span");
        span.textContent = text;
        layer.append(span);
        return span;
      });
      return { items, spans };
    }),
  };
}

function loads(doc: PdfDoc) {
  const destroy = vi.fn();
  loadPdf.mockReturnValue({ promise: Promise.resolve(doc), destroy });
  return destroy;
}

let passage: { status: number; body?: PassageResponse };
const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () =>
  new Response(JSON.stringify(passage.body ?? { error: { code: "NOT_FOUND" } }), { status: passage.status }),
);
const scrollIntoView = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  passage = { status: 200, body: { fileUrl: URL_, title: "Biology notes", text: "Mitosis splits the nucleus into two.", page: { start: 2, end: 2 } } };
  vi.stubGlobal("fetch", fetchMock);
  Element.prototype.scrollIntoView = scrollIntoView;
  // Nothing scrolls into view by itself in jsdom: only pages the panel force-renders get drawn.
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

afterEach(() => vi.unstubAllGlobals());

describe("SourcePanel", () => {
  it("shows 'Opening PDF…', then the title, page label and an 'Open in Notes' link", async () => {
    loads(fakeDoc({ 1: [], 2: ["Mitosis splits the nucleus into two."] }));
    render(<SourcePanel citation={cite} onClose={() => {}} />);
    expect(screen.getByText("Opening PDF…")).toBeInTheDocument();
    expect(await screen.findByText("Biology notes")).toBeInTheDocument();
    expect(screen.getByText("p. 2")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open in Notes" })).toHaveAttribute("href", `/notes?focus=${NOTE}`);
    await waitFor(() => expect(screen.queryByText("Opening PDF…")).not.toBeInTheDocument());
  });

  it("asks the passage route for the citation's chunk, and omits ?chunk for old citations", async () => {
    loads(fakeDoc({ 1: [], 2: [] }));
    const { unmount } = render(<SourcePanel citation={cite} onClose={() => {}} />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(fetchMock.mock.calls[0][0]).toBe(`/api/notes/${NOTE}/passage?chunk=${CHUNK}`);
    unmount();
    fetchMock.mockClear();
    render(<SourcePanel citation={{ ...cite, chunkId: undefined, page: undefined }} onClose={() => {}} />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(fetchMock.mock.calls[0][0]).toBe(`/api/notes/${NOTE}/passage`);
  });

  it("renders the cited page, highlights the passage and scrolls it into view", async () => {
    const doc = fakeDoc({ 1: ["Intro"], 2: ["Before. ", "Mitosis splits the nucleus into two.", " After."] });
    loads(doc);
    render(<SourcePanel citation={cite} onClose={() => {}} />);
    const mark = await screen.findByText("Mitosis splits the nucleus into two.", { selector: "mark" });
    expect(doc.renderPage).toHaveBeenCalledWith(2, expect.any(HTMLCanvasElement), expect.any(HTMLElement), expect.any(Number));
    expect(scrollIntoView).toHaveBeenCalled();
    expect(scrollIntoView.mock.contexts.at(-1)).toBe(mark);
    expect(screen.queryByText("Before.", { selector: "mark" })).not.toBeInTheDocument();
  });

  it("sizes each page box from that page's own dimensions when page sizes differ", async () => {
    // Slides 1–22 at 4:3, the rest A4 landscape: one shared ratio stretches half the deck (and its highlights).
    const doc = { ...fakeDoc({ 1: [], 2: ["Mitosis splits the nucleus into two."] }), pageAspectRatios: [0.75, 0.5] };
    loads(doc);
    render(<SourcePanel citation={cite} onClose={() => {}} />);
    await screen.findByText("Mitosis splits the nucleus into two.", { selector: "mark" });
    const [first, second] = screen.getAllByTestId("pdf-page");
    // jsdom has no layout, so the panel uses its 600px fallback width.
    expect(first.style.height).toBe("450px");
    expect(second.style.height).toBe("300px");
  });

  it("wraps only the matched part of a partially matching item", async () => {
    passage.body = { ...passage.body!, text: "the nucleus" };
    loads(fakeDoc({ 1: [], 2: ["Mitosis splits the nucleus into two."] }));
    render(<SourcePanel citation={cite} onClose={() => {}} />);
    const mark = await screen.findByText("the nucleus", { selector: "mark" });
    expect(mark.parentElement).toHaveTextContent("Mitosis splits the nucleus into two.");
  });

  it("falls back to the snippet when the route has no chunk text", async () => {
    passage.body = { ...passage.body!, text: null, page: null };
    loads(fakeDoc({ 1: [], 2: ["Mitosis splits the nucleus into two."] }));
    render(<SourcePanel citation={cite} onClose={() => {}} />);
    expect(await screen.findByText("Mitosis splits the nucleus", { selector: "mark" })).toBeInTheDocument();
  });

  it("says it couldn't pinpoint the passage when nothing matches (still shows the page)", async () => {
    const doc = fakeDoc({ 1: [], 2: ["Something unrelated entirely."] });
    loads(doc);
    render(<SourcePanel citation={cite} onClose={() => {}} />);
    expect(await screen.findByText("Couldn't pinpoint the passage on this page.")).toBeInTheDocument();
    expect(doc.renderPage).toHaveBeenCalledWith(2, expect.anything(), expect.anything(), expect.any(Number));
  });

  it("says the source is no longer available on 404", async () => {
    passage = { status: 404 };
    render(<SourcePanel citation={cite} onClose={() => {}} />);
    expect(await screen.findByText("This source is no longer available.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open in Notes" })).toBeInTheDocument();
    expect(loadPdf).not.toHaveBeenCalled();
  });

  it("says it couldn't open the PDF when loading fails", async () => {
    loadPdf.mockReturnValue({ promise: Promise.reject(new Error("CORS")), destroy: vi.fn() });
    render(<SourcePanel citation={cite} onClose={() => {}} />);
    expect(await screen.findByText("Couldn't open this PDF.")).toBeInTheDocument();
  });

  it("clamps a cited page beyond the document to its last page", async () => {
    passage.body = { ...passage.body!, page: { start: 9, end: 9 } };
    const doc = fakeDoc({ 1: [], 2: ["Mitosis splits the nucleus into two."] }, 2);
    loads(doc);
    render(<SourcePanel citation={cite} onClose={() => {}} />);
    await screen.findByText("Mitosis splits the nucleus into two.", { selector: "mark" });
    expect(doc.renderPage.mock.calls.map((c) => c[0])).toEqual([2]);
  });

  it("destroys the previous load when the citation changes and shows only the new source", async () => {
    const destroyFirst = vi.fn();
    loadPdf.mockReturnValueOnce({ promise: new Promise(() => {}), destroy: destroyFirst });
    const { rerender } = render(<SourcePanel citation={cite} onClose={() => {}} />);
    await waitFor(() => expect(loadPdf).toHaveBeenCalledTimes(1));

    passage.body = { fileUrl: "https://blob.vercel-storage.com/notes/chem.pdf", title: "Chemistry", text: "Atoms bond.", page: { start: 1, end: 1 } };
    loads(fakeDoc({ 1: ["Atoms bond."] }));
    rerender(<SourcePanel citation={{ ...cite, id: "S2", noteId: "507f1f77bcf86cd799439013", chunkId: undefined }} onClose={() => {}} />);

    expect(await screen.findByText("Chemistry")).toBeInTheDocument();
    expect(destroyFirst).toHaveBeenCalled();
    expect(screen.queryByText("Biology notes")).not.toBeInTheDocument();
    expect(await screen.findByText("Atoms bond.", { selector: "mark" })).toBeInTheDocument();
  });

  it("draws only the cited pages up front for a 300-page document", async () => {
    passage.body = { ...passage.body!, page: { start: 150, end: 150 } };
    const doc = fakeDoc({ 150: ["Mitosis splits the nucleus into two."] }, 300);
    loads(doc);
    render(<SourcePanel citation={cite} onClose={() => {}} />);
    // 300 placeholders are slow to mount in jsdom.
    await screen.findByText("Mitosis splits the nucleus into two.", { selector: "mark" }, { timeout: 4000 });
    expect(doc.renderPage.mock.calls.length).toBeLessThanOrEqual(5);
    expect(screen.getAllByTestId("pdf-page")).toHaveLength(300);
  }, 15_000);

  it("closes on Escape and on the 'Close source' button, which gets focus on open", async () => {
    loads(fakeDoc({ 1: [], 2: [] }));
    const onClose = vi.fn();
    render(<SourcePanel citation={cite} onClose={onClose} />);
    const close = screen.getByRole("button", { name: "Close source" });
    expect(close).toHaveFocus();
    fireEvent.click(close);
    await act(async () => {
      fireEvent.keyDown(document, { key: "Escape" });
    });
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
