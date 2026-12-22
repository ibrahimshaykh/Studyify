"use client";

import { useState } from "react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { MarkdownText } from "@/components/chat/markdown-content";
import { cn } from "@/lib/utils";

type Summary = {
  _id: string;
  noteId: string;
  noteName?: string;
  content: string;
  updatedAt: string;
  truncated?: boolean;
};

// Roughly the point past which 3 clamped lines start hiding real content —
// used to decide whether the expand toggle is worth showing at all.
const CLAMP_THRESHOLD_CHARS = 200;

export function SummaryCard({
  summary,
  onDownloadPdf,
  onDownloadCsv,
  onDelete,
  onRegenerate,
  isRegenerating = false,
}: {
  summary: Summary;
  onDownloadPdf: (summary: Summary) => void;
  onDownloadCsv: (summary: Summary) => void;
  onDelete: (id: string) => void;
  onRegenerate: (noteId: string) => void;
  isRegenerating?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const isLong = summary.content.length > CLAMP_THRESHOLD_CHARS;

  return (
    <Card className="group relative flex flex-col gap-2 overflow-hidden p-4 transition-transform duration-200 hover:-translate-y-0.5">
      <span
        aria-hidden="true"
        className="absolute inset-x-0 top-0 h-0.5 bg-accent-gradient opacity-0 transition-opacity duration-200 group-hover:opacity-100"
      />
      <div className="flex items-center justify-between">
        <h3 className="font-medium">{summary.noteName ?? "Untitled note"}</h3>
        <Button variant="ghost" size="sm" onClick={() => onDelete(summary._id)}>
          Delete
        </Button>
      </div>
      {summary.truncated && (
        <p className="text-xs text-muted-foreground">
          Note: source was long; this summary covers the first part.
        </p>
      )}
      <div className={cn("text-sm text-muted-foreground", !expanded && "line-clamp-3")}>
        <MarkdownText text={summary.content} />
      </div>
      {isLong && (
        <button
          type="button"
          onClick={() => setExpanded((current) => !current)}
          className="self-start text-xs font-medium text-accent-from hover:underline"
        >
          {expanded ? "Show less" : "Show more"}
        </button>
      )}
      <div className="flex gap-2">
        <Button size="sm" onClick={() => onDownloadPdf(summary)}>
          Download PDF
        </Button>
        <Button size="sm" variant="outline" onClick={() => onDownloadCsv(summary)}>
          Download CSV
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={isRegenerating}
          onClick={() => onRegenerate(summary.noteId)}
        >
          {isRegenerating ? "Regenerating…" : "Regenerate"}
        </Button>
      </div>
    </Card>
  );
}
