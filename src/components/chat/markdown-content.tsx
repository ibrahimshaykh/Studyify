import { Fragment, useMemo, type ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import type { Citation } from "@/lib/rag/types";
import { splitCitationMarkers } from "./citation-badges";
import { cn } from "@/lib/utils";

/** Walks rendered markdown children, replacing `[Sn]` markers in every text leaf with a citation badge. */
function injectCitations(children: ReactNode, citations: Citation[]): ReactNode {
  if (typeof children === "string") {
    if (!children.includes("[S")) return children;
    return splitCitationMarkers(children, citations);
  }
  if (Array.isArray(children)) {
    return children.map((child, i) => <Fragment key={i}>{injectCitations(child, citations)}</Fragment>);
  }
  return children;
}

const headingClass = "mt-2 mb-1 text-sm font-semibold first:mt-0";

function markdownComponents(citations: Citation[]): Components {
  const inject = (children: ReactNode) => injectCitations(children, citations);
  return {
    p: ({ children }) => <p className="mb-2 last:mb-0">{inject(children)}</p>,
    li: ({ children }) => <li>{inject(children)}</li>,
    strong: ({ children }) => <strong className="font-semibold">{inject(children)}</strong>,
    em: ({ children }) => <em className="italic">{inject(children)}</em>,
    h1: ({ children }) => <h1 className={cn(headingClass, "text-base")}>{inject(children)}</h1>,
    h2: ({ children }) => <h2 className={headingClass}>{inject(children)}</h2>,
    h3: ({ children }) => <h3 className={headingClass}>{inject(children)}</h3>,
    h4: ({ children }) => <h4 className={headingClass}>{inject(children)}</h4>,
    h5: ({ children }) => <h5 className={headingClass}>{inject(children)}</h5>,
    h6: ({ children }) => <h6 className={headingClass}>{inject(children)}</h6>,
    blockquote: ({ children }) => (
      <blockquote className="mb-2 border-l-2 border-border pl-3 text-muted-foreground last:mb-0">
        {inject(children)}
      </blockquote>
    ),
    ul: ({ children }) => <ul className="mb-2 list-disc space-y-0.5 pl-5 last:mb-0">{inject(children)}</ul>,
    ol: ({ children }) => <ol className="mb-2 list-decimal space-y-0.5 pl-5 last:mb-0">{inject(children)}</ol>,
    code: ({ children }) => <code className="rounded bg-foreground/10 px-1 py-0.5 text-[0.85em]">{children}</code>,
    pre: ({ children }) => (
      <pre className="mb-2 overflow-x-auto rounded-md bg-foreground/10 p-2 text-[0.85em] last:mb-0">{children}</pre>
    ),
    a: ({ href, children }) => (
      <a href={href} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">
        {children}
      </a>
    ),
  };
}

/**
 * Assistant reply text, rendered as Markdown with `[Sn]` markers turned into citation badges.
 * The component map is memoized: a fresh map is a fresh set of component types, which would remount the
 * whole message (and every citation chip in it) on each parent render.
 */
export function MarkdownMessage({ text, citations }: { text: string; citations: Citation[] }) {
  const components = useMemo(() => markdownComponents(citations), [citations]);
  return <ReactMarkdown components={components}>{text}</ReactMarkdown>;
}

/** Plain Markdown with no citations (summaries have none). */
export function MarkdownText({ text }: { text: string }) {
  return <ReactMarkdown components={markdownComponents([])}>{text}</ReactMarkdown>;
}
