"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { X } from "lucide-react";
import type { Citation, PageRange } from "@/lib/rag/types";
import { pdfPageRange, type PassageResponse } from "@/lib/chat/pdf-citation";
import { loadPdf, type PdfDoc, type RenderedPage } from "@/lib/pdf/load-pdf";
import { matchPassage, type ItemRange } from "@/lib/pdf/match-passage";
import { Skeleton } from "@/components/ui/skeleton";

type State =
  | { status: "loading" }
  | { status: "gone" }
  | { status: "failed" }
  | { status: "ready"; meta: PassageResponse; doc: PdfDoc };

/** Pages within this distance of the visible area get drawn ahead of scrolling. */
const PRELOAD_MARGIN = "800px 0px";
const RESIZE_DEBOUNCE_MS = 200;
const FALLBACK_WIDTH = 600;

function pageLabel(range: PageRange | null): string {
  if (!range) return "";
  return range.start === range.end ? `p. ${range.start}` : `pp. ${range.start}–${range.end}`;
}

function clampRange(range: PageRange, numPages: number): PageRange {
  const start = Math.min(Math.max(range.start, 1), numPages);
  return { start, end: Math.min(Math.max(range.end, start), numPages) };
}

/** Wraps each matched character range in a <mark>; returns the first mark (in document order). */
function markRanges(ranges: ItemRange[], rendered: Map<number, RenderedPage>): HTMLElement | null {
  const byItem = new Map<string, ItemRange[]>();
  for (const r of ranges) {
    const key = `${r.pageNumber}:${r.itemIndex}`;
    byItem.set(key, [...(byItem.get(key) ?? []), r]);
  }
  let first: HTMLElement | null = null;
  for (const group of byItem.values()) {
    const { pageNumber, itemIndex } = group[0];
    const page = rendered.get(pageNumber);
    const span = page?.spans[itemIndex];
    const text = page?.items[itemIndex];
    if (!span || text === undefined) continue;
    const parts: (string | HTMLElement)[] = [];
    let at = 0;
    for (const r of [...group].sort((a, b) => a.start - b.start)) {
      if (r.start < at) continue; // overlapping fallback sentences: keep the first
      if (r.start > at) parts.push(text.slice(at, r.start));
      const mark = document.createElement("mark");
      mark.textContent = text.slice(r.start, r.end);
      parts.push(mark);
      first ??= mark;
      at = r.end;
    }
    if (at < text.length) parts.push(text.slice(at));
    span.replaceChildren(...parts);
    span.dataset.highlight = "true";
  }
  return first;
}

function PdfPage({
  doc,
  pageNumber,
  width,
  eager,
  root,
  onRendered,
}: {
  doc: PdfDoc;
  pageNumber: number;
  width: number;
  eager: boolean;
  root: HTMLElement | null;
  onRendered: (pageNumber: number, page: RenderedPage) => void;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const layerRef = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const visible = eager || near;

  useEffect(() => {
    const box = boxRef.current;
    if (eager || near || !box) return;
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setNear(true), {
      root,
      rootMargin: PRELOAD_MARGIN,
    });
    io.observe(box);
    return () => io.disconnect();
  }, [eager, near, root]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const layer = layerRef.current;
    if (!visible || !canvas || !layer) return;
    let cancelled = false;
    doc
      .renderPage(pageNumber, canvas, layer, width)
      .then((page) => !cancelled && onRendered(pageNumber, page))
      .catch(() => {}); // cancelled by a newer render, or the document was closed
    return () => {
      cancelled = true;
    };
  }, [visible, doc, pageNumber, width, onRendered]);

  return (
    <div
      ref={boxRef}
      data-testid="pdf-page"
      data-page={pageNumber}
      className="relative mx-auto mb-3 overflow-hidden bg-white shadow-sm ring-1 ring-black/10 last:mb-0"
      style={{ width, height: Math.round(width * (doc.pageAspectRatios[pageNumber - 1] ?? 1)) }}
    >
      <canvas ref={canvasRef} className="block h-full w-full" />
      <div
        ref={layerRef}
        aria-hidden={!visible}
        className="absolute inset-0 overflow-clip leading-none [&_.markedContent]:top-0 [&_.markedContent]:h-0 [&_:is(span,br)]:absolute [&_:is(span,br)]:origin-top-left [&_:is(span,br)]:cursor-text [&_:is(span,br)]:whitespace-pre [&_:is(span,br)]:text-transparent [&_mark]:rounded-xs [&_mark]:bg-yellow-300/55 [&_mark]:text-transparent [&_mark]:mix-blend-multiply"
      />
    </div>
  );
}

function PdfPages({ doc, range, passageText }: { doc: PdfDoc; range: PageRange; passageText: string }) {
  const bodyRef = useRef<HTMLDivElement>(null);
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(FALLBACK_WIDTH);
  const [notFound, setNotFound] = useState(false);
  const rendered = useRef(new Map<number, RenderedPage>());
  const scrolledToMark = useRef(false);

  // Track the panel's width; re-render pages after resizing settles.
  useEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    setRoot(body);
    const measure = () => {
      const inner = body.clientWidth - 24; // p-3 on both sides
      if (inner > 0) setWidth(Math.floor(inner));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ro = new ResizeObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(measure, RESIZE_DEBOUNCE_MS);
    });
    ro.observe(body);
    return () => {
      clearTimeout(timer);
      ro.disconnect();
    };
  }, []);

  // Show the cited page straight away, before it's drawn.
  useEffect(() => {
    bodyRef.current?.querySelector(`[data-page="${range.start}"]`)?.scrollIntoView({ block: "start" });
  }, [range.start]);

  const onRendered = useCallback(
    (pageNumber: number, page: RenderedPage) => {
      rendered.current.set(pageNumber, page);
      if (pageNumber < range.start || pageNumber > range.end) return;
      const targets: number[] = [];
      for (let p = range.start; p <= range.end; p++) targets.push(p);
      if (!targets.every((p) => rendered.current.has(p))) return;

      const pages = targets.map((p) => ({ pageNumber: p, items: rendered.current.get(p)!.items }));
      const first = markRanges(matchPassage(pages, passageText), rendered.current);
      setNotFound(!first);
      if (first && !scrolledToMark.current) {
        scrolledToMark.current = true;
        first.scrollIntoView({ block: "center" });
      }
    },
    [range.start, range.end, passageText],
  );

  return (
    <>
      {notFound && (
        <p role="status" className="border-b border-border bg-card/80 px-4 py-2 text-xs text-muted-foreground">
          Couldn&apos;t pinpoint the passage on this page.
        </p>
      )}
      <div ref={bodyRef} className="min-h-0 flex-1 overflow-y-auto bg-muted/50 p-3">
        {Array.from({ length: doc.numPages }, (_, i) => i + 1).map((n) => (
          <PdfPage
            key={n}
            doc={doc}
            pageNumber={n}
            width={width}
            eager={n >= range.start && n <= range.end}
            root={root}
            onRendered={onRendered}
          />
        ))}
      </div>
    </>
  );
}

/**
 * The original PDF behind a chat citation, opened at the cited page with the passage highlighted.
 * Rendered beside the chat (full screen on narrow viewports) by the chat page.
 */
export default function SourcePanel({ citation, onClose }: { citation: Citation; onClose: () => void }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const { noteId, chunkId, locLabel, snippet } = citation;
  // State belongs to the citation it was loaded for; another citation reads as loading until its own arrives.
  const sourceKey = `${noteId}|${chunkId ?? ""}|${locLabel}|${snippet}`;
  const [loaded, setLoaded] = useState<{ key: string; state: State } | null>(null);
  const state: State = loaded?.key === sourceKey ? loaded.state : { status: "loading" };

  useEffect(() => closeRef.current?.focus(), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    let cancelled = false;
    let handle: ReturnType<typeof loadPdf> | null = null;
    const abort = new AbortController();
    const setState = (next: State) => setLoaded({ key: sourceKey, state: next });

    (async () => {
      const query = chunkId ? `?chunk=${encodeURIComponent(chunkId)}` : "";
      let meta: PassageResponse;
      try {
        const res = await fetch(`/api/notes/${encodeURIComponent(noteId)}/passage${query}`, { signal: abort.signal });
        if (cancelled) return;
        if (res.status === 404) return setState({ status: "gone" });
        if (!res.ok) return setState({ status: "failed" });
        meta = (await res.json()) as PassageResponse;
      } catch {
        if (!cancelled) setState({ status: "failed" });
        return;
      }
      if (cancelled) return;
      handle = loadPdf(meta.fileUrl);
      try {
        const doc = await handle.promise;
        if (!cancelled) setState({ status: "ready", meta, doc });
      } catch {
        if (!cancelled) setState({ status: "failed" });
      }
    })();

    return () => {
      cancelled = true;
      abort.abort();
      handle?.destroy();
    };
    // sourceKey includes locLabel/snippet: an old citation (no chunkId) of the same note can point at another page.
  }, [sourceKey, noteId, chunkId]);

  const cited = state.status === "ready" ? (state.meta.page ?? pdfPageRange(citation)) : pdfPageRange(citation);
  const title = state.status === "ready" ? state.meta.title : citation.sourceName;

  return (
    <aside aria-label="Source" className="flex h-full min-h-0 flex-col bg-card/95 backdrop-blur-md">
      <header className="flex items-center gap-3 border-b border-border px-4 py-3">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-foreground">{title}</p>
          <p className="text-xs text-muted-foreground">{pageLabel(cited)}</p>
        </div>
        <Link
          href={`/notes?focus=${encodeURIComponent(noteId)}`}
          className="shrink-0 rounded-md border border-border px-2 py-1 text-xs text-foreground transition-colors duration-150 hover:border-accent-from/60 focus:outline-none focus-visible:border-accent-from/60"
        >
          Open in Notes
        </Link>
        <button
          ref={closeRef}
          type="button"
          aria-label="Close source"
          onClick={onClose}
          className="shrink-0 rounded-md p-1 text-muted-foreground transition-colors duration-150 hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-from/60"
        >
          <X className="size-4" aria-hidden="true" />
        </button>
      </header>

      {state.status === "loading" && (
        <div className="flex-1 space-y-3 p-3" role="status">
          <p className="text-xs text-muted-foreground">Opening PDF&hellip;</p>
          <Skeleton className="mx-auto aspect-[1/1.3] w-full max-w-xl" />
        </div>
      )}
      {state.status === "gone" && (
        <p role="status" className="p-4 text-sm text-muted-foreground">
          This source is no longer available.
        </p>
      )}
      {state.status === "failed" && (
        <p role="status" className="p-4 text-sm text-muted-foreground">
          Couldn&apos;t open this PDF.
        </p>
      )}
      {state.status === "ready" && (
        <PdfPages
          key={sourceKey}
          doc={state.doc}
          range={clampRange(cited ?? { start: 1, end: 1 }, state.doc.numPages)}
          passageText={state.meta.text ?? snippet}
        />
      )}
    </aside>
  );
}
