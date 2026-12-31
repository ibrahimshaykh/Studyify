"use client";

import { useContext, type ReactNode } from "react";
import Link from "next/link";
import type { Citation } from "@/lib/rag/types";
import { pdfPageRange } from "@/lib/chat/pdf-citation";
import { cn } from "@/lib/utils";
import { SourceViewerContext } from "./source-viewer-context";

/** Only the exact `[S<digits>]` form is a citation; anything looser stays plain text. */
const CITATION_MARK = /\[S(\d+)\]/g;

/** URL sources open the page itself (http(s) only); file sources open the note in Studyify. */
export function citationHref(c: Citation): { href: string; external: boolean } {
  if (c.sourceUrl && /^https?:\/\//i.test(c.sourceUrl)) return { href: c.sourceUrl, external: true };
  return { href: `/notes?focus=${encodeURIComponent(c.noteId)}`, external: false };
}

export function sourceLabel(c: Citation): string {
  return c.locLabel ? `${c.sourceName} \u00b7 ${c.locLabel}` : c.sourceName;
}

export function SourceLink({
  citation,
  className,
  children,
  label,
}: {
  citation: Citation;
  className: string;
  children: ReactNode;
  label?: string;
}) {
  const openSource = useContext(SourceViewerContext);
  // PDF sources open beside the chat (with the passage highlighted) when the page offers a viewer.
  if (openSource && pdfPageRange(citation)) {
    return (
      <button
        type="button"
        aria-label={label}
        title={label}
        className={cn("cursor-pointer", className)}
        onClick={(e) => openSource(citation, e.currentTarget)}
      >
        {children}
      </button>
    );
  }
  const { href, external } = citationHref(citation);
  if (external) {
    return (
      <a href={href} target="_blank" rel="noopener noreferrer" aria-label={label} title={label} className={className}>
        {children}
      </a>
    );
  }
  return (
    <Link href={href} aria-label={label} title={label} className={className}>
      {children}
    </Link>
  );
}

const focusRing = "focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-from/60";
export const citationBadgeClass = cn(
  "mx-0.5 inline-flex -translate-y-px items-center rounded-md border border-accent-from/40 bg-accent-from/10 px-1 align-baseline text-[0.7rem] leading-4 font-medium text-foreground no-underline transition-colors duration-150 hover:border-accent-from/70 hover:bg-accent-from/20",
  focusRing,
);

/**
 * Splits text on every known `[Sn]` marker into alternating plain strings and citation badges;
 * unknown ids stay plain text. Shared by the plain-text and Markdown renderers.
 */
export function splitCitationMarkers(text: string, citations: Citation[]): ReactNode[] {
  const byId = new Map(citations.map((c) => [c.id, c]));
  const nodes: ReactNode[] = [];
  let last = 0;
  for (const match of text.matchAll(CITATION_MARK)) {
    const citation = byId.get(`S${match[1]}`);
    if (!citation) continue; // unknown ids stay plain text
    const start = match.index;
    if (start > last) nodes.push(text.slice(last, start));
    nodes.push(
      <SourceLink key={`${start}-${citation.id}`} citation={citation} label={`Source ${citation.id}: ${sourceLabel(citation)}`} className={citationBadgeClass}>
        {citation.id}
      </SourceLink>,
    );
    last = start + match[0].length;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

/** Message text with each known `[Sn]` marker rendered as a badge linking to its source. */
export function CitationText({ text, citations }: { text: string; citations: Citation[] }) {
  return <>{splitCitationMarkers(text, citations)}</>;
}

/** The sources an answer drew on ("sourceName, middle dot, locLabel"), one entry per note + location. */
export function SourcesRow({ citations }: { citations: Citation[] }) {
  const seen = new Set<string>();
  const unique = citations.filter((c) => {
    const key = `${c.noteId}\u0000${c.locLabel}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  if (unique.length === 0) return null;
  return (
    <ul aria-label="Sources" className="mt-2 flex flex-wrap gap-1">
      {unique.map((c) => (
        <li key={`${c.noteId}-${c.locLabel}`} className="min-w-0 max-w-full">
          <SourceLink
            citation={c}
            className={cn(
              "inline-block max-w-full truncate rounded-md border border-border bg-background/60 px-2 py-0.5 text-xs text-muted-foreground transition-colors duration-150 hover:border-accent-from/60 hover:text-foreground",
              focusRing,
            )}
          >
            {sourceLabel(c)}
          </SourceLink>
        </li>
      ))}
    </ul>
  );
}
