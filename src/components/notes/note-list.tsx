"use client";

import { useEffect, useRef } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { FileText, FolderOpen, Link2 } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import type { NoteStage } from "@/lib/rag/types";
import { cn } from "@/lib/utils";

export type NoteRow = {
  _id: string;
  title: string;
  fileType: string;
  status: "processing" | "ready" | "failed";
  sizeBytes: number;
  stage?: NoteStage | null;
  errorMessage?: string | null;
  chunkCount?: number;
  sourceType?: "file" | "url";
  sourceUrl?: string | null;
};

const STAGE_LABEL: Record<NoteStage, string> = {
  queued: "Queued…",
  extracting: "Reading…",
  embedding: "Indexing…",
  finalizing: "Finishing up…",
  reindexing: "Re-indexing…",
};

/** A note whose ingestion is still running (including a re-index of a ready note). */
export function isNoteBusy(n: Pick<NoteRow, "status" | "stage">): boolean {
  // A failed run leaves its last `stage` behind, so `stage` alone doesn't mean busy.
  return n.status === "processing" || (n.status !== "failed" && !!n.stage);
}

function statusOf(n: NoteRow): { text: string; tone: "muted" | "busy" | "error" | "warn" } {
  if (n.status === "failed") return { text: n.errorMessage || "Processing failed.", tone: "error" };
  if (isNoteBusy(n)) return { text: (n.stage && STAGE_LABEL[n.stage]) || "Processing…", tone: "busy" };
  if (n.errorMessage) return { text: `Last re-index failed: ${n.errorMessage}`, tone: "warn" };
  if (n.chunkCount === undefined) return { text: "Ready", tone: "muted" };
  return { text: `Ready · ${n.chunkCount} ${n.chunkCount === 1 ? "chunk" : "chunks"}`, tone: "muted" };
}

/** Parsed http(s) source of a web note, or null. */
function webSource(n: NoteRow): URL | null {
  if (n.sourceType !== "url" || !n.sourceUrl) return null;
  try {
    const u = new URL(n.sourceUrl);
    return u.protocol === "https:" || u.protocol === "http:" ? u : null;
  } catch {
    return null;
  }
}

const canRetry = (n: NoteRow) => n.status === "failed" || (n.status === "ready" && n.chunkCount === 0 && !n.stage);

export function NoteList({
  notes,
  onDelete,
  onRetry,
  retryingId = null,
  focusId = null,
}: {
  notes: NoteRow[];
  onDelete: (id: string) => void;
  onRetry?: (id: string) => void;
  retryingId?: string | null;
  focusId?: string | null;
}) {
  const prefersReducedMotion = useReducedMotion();
  const rowRefs = useRef(new Map<string, HTMLElement>());
  const scrolledTo = useRef<string | null>(null);
  const focusPresent = !!focusId && notes.some((n) => n._id === focusId);

  // Bring the note opened from a chat citation (/notes?focus=<id>) into view once.
  useEffect(() => {
    if (!focusId || !focusPresent || scrolledTo.current === focusId) return;
    scrolledTo.current = focusId;
    rowRefs.current.get(focusId)?.scrollIntoView?.({
      block: "center",
      behavior: prefersReducedMotion ? "auto" : "smooth",
    });
  }, [focusId, focusPresent, prefersReducedMotion]);

  function confirmDelete(n: NoteRow) {
    if (window.confirm(`Delete "${n.title}"? Its summary, quiz and search index are removed too.`)) onDelete(n._id);
  }

  if (notes.length === 0) {
    return (
      <Card className="relative flex flex-col items-center gap-2 overflow-hidden p-10 text-center">
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_0%,var(--color-accent-glow),transparent_60%)] opacity-30"
        />
        <FolderOpen className="relative h-8 w-8 text-muted-foreground" />
        <p className="relative font-semibold">No notes yet</p>
        <p className="relative max-w-sm text-sm text-muted-foreground">
          Upload a file or add a web page above. It becomes searchable, summarizable, and quizzable.
        </p>
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      {notes.map((note, i) => {
        const web = webSource(note);
        const status = statusOf(note);
        const focused = note._id === focusId;
        return (
          <motion.div
            key={note._id}
            data-note-id={note._id}
            aria-current={focused ? "true" : undefined}
            ref={(el: HTMLDivElement | null) => {
              if (el) rowRefs.current.set(note._id, el);
              else rowRefs.current.delete(note._id);
            }}
            initial={prefersReducedMotion ? false : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.3, ease: "easeOut", delay: Math.min(i * 0.05, 0.4) }}
          >
            <Card
              className={cn(
                "group relative flex flex-row items-center justify-between gap-3 overflow-hidden p-4 transition-transform duration-200 hover:-translate-y-0.5",
                focused && "ring-2 ring-accent-from/60",
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  "absolute inset-x-0 top-0 h-0.5 bg-accent-gradient opacity-0 transition-opacity duration-200 group-hover:opacity-100",
                  focused && "opacity-100",
                )}
              />
              <div className="flex min-w-0 items-center gap-3">
                <span
                  role="img"
                  aria-label={web ? "Web page" : "File"}
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-border bg-background/50 text-muted-foreground transition-colors duration-200 group-hover:text-foreground"
                >
                  {web ? <Link2 aria-hidden="true" className="h-5 w-5" /> : <FileText aria-hidden="true" className="h-5 w-5" />}
                </span>
                <div className="min-w-0">
                  <p className="truncate font-medium" dir="auto">
                    {note.title}
                  </p>
                  <p className="flex min-w-0 flex-wrap items-center gap-x-1 text-sm text-muted-foreground">
                    {web ? (
                      <a
                        href={web.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="truncate underline-offset-2 hover:text-foreground hover:underline"
                      >
                        {web.hostname}
                      </a>
                    ) : (
                      <span>
                        {note.fileType.toUpperCase()} {"·"} {(note.sizeBytes / (1024 * 1024)).toFixed(1)}MB
                      </span>
                    )}
                    <span aria-hidden="true">{"·"}</span>
                    <span
                      className={cn(
                        status.tone === "error" && "text-destructive",
                        status.tone === "warn" && "text-amber-600 dark:text-amber-400",
                        status.tone === "busy" && "animate-pulse",
                      )}
                    >
                      {status.text}
                    </span>
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {canRetry(note) && onRetry && (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={retryingId === note._id}
                    onClick={() => onRetry(note._id)}
                  >
                    {retryingId === note._id ? "Retrying…" : "Retry"}
                  </Button>
                )}
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-muted-foreground hover:text-destructive"
                  onClick={() => confirmDelete(note)}
                >
                  Delete
                </Button>
              </div>
            </Card>
          </motion.div>
        );
      })}
    </div>
  );
}
