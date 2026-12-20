"use client";

import { useEffect, useRef, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { FileText, FolderOpen, Link2 } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { formatResetTime, useNow } from "@/components/chat/limit-notice";
import type { IngestErrorCode, NoteStage } from "@/lib/rag/types";
import { isStaleQueued, STALE_QUEUED_MS } from "@/lib/note-stale";
import { cn } from "@/lib/utils";

export type NoteRow = {
  _id: string;
  title: string;
  fileType: string;
  status: "processing" | "ready" | "failed";
  sizeBytes: number;
  stage?: NoteStage | null;
  errorMessage?: string | null;
  errorCode?: IngestErrorCode | string | null;
  /** Stage "waiting": when indexing resumes. Failed with EMBEDDING_LIMIT: when Retry can work. */
  resumeAt?: string | null;
  chunkCount?: number;
  sourceType?: "file" | "url";
  sourceUrl?: string | null;
  truncated?: boolean;
  /** Last change (ISO): a note "queued" for too long was never picked up and can be retried. */
  updatedAt?: string | null;
};

const STAGE_LABEL: Record<NoteStage, string> = {
  queued: "Queued\u2026",
  extracting: "Reading\u2026",
  embedding: "Indexing\u2026",
  finalizing: "Finishing\u2026",
  reindexing: "Re-indexing\u2026",
  waiting: "Indexing paused \u2014 limit reached.",
};

type Clock = { now: number; timeZone?: string; locale?: string };

/** Milliseconds of a future `resumeAt`, else null (missing, invalid or already past). */
function pendingResume(n: Pick<NoteRow, "resumeAt">, now: number): number | null {
  const ms = n.resumeAt ? Date.parse(n.resumeAt) : NaN;
  return Number.isFinite(ms) && ms > now ? ms : null;
}

const isEmbeddingLimit = (n: NoteRow) => n.status === "failed" && n.errorCode === "EMBEDDING_LIMIT";

/** A note whose ingestion is still running (including a re-index of a ready note). */
export function isNoteBusy(n: Pick<NoteRow, "status" | "stage">): boolean {
  // A failed run leaves its last `stage` behind, so `stage` alone doesn't mean busy.
  return n.status === "processing" || (n.status !== "failed" && !!n.stage);
}

function statusOf(n: NoteRow, clock: Clock): { text: string; tone: "muted" | "busy" | "error" | "warn" } {
  const resume = pendingResume(n, clock.now);
  const at = resume !== null ? formatResetTime(resume, clock.now, clock.timeZone, clock.locale) : "";
  if (isEmbeddingLimit(n)) {
    const lead = n.errorMessage || "Indexing limit reached.";
    if (resume !== null) return { text: `${lead} Try again after ${at}.`, tone: "error" };
    return { text: n.resumeAt ? `${lead} You can try again now.` : lead, tone: "error" };
  }
  if (n.status === "failed") return { text: n.errorMessage || "Processing failed.", tone: "error" };
  if (isStaleQueued(n, clock.now)) return { text: "Still waiting to start. Try again.", tone: "warn" };
  if (isNoteBusy(n) && n.stage === "waiting") {
    const text = resume !== null ? `${STAGE_LABEL.waiting} Continues automatically after ${at}.` : STAGE_LABEL.waiting;
    return { text, tone: "warn" };
  }
  if (isNoteBusy(n)) return { text: (n.stage && STAGE_LABEL[n.stage]) || "Processing\u2026", tone: "busy" };
  if (n.errorMessage) return { text: `Last re-index failed: ${n.errorMessage}`, tone: "warn" };
  let text = "Ready";
  if (n.chunkCount !== undefined) text += ` \u00b7 ${n.chunkCount} ${n.chunkCount === 1 ? "chunk" : "chunks"}`;
  if (n.truncated) text += " \u00b7 partially indexed";
  return { text, tone: "muted" };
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

const canRetry = (n: NoteRow) =>
  n.status === "failed" || (n.status === "ready" && n.chunkCount === 0 && !n.stage) || isStaleQueued(n);

/** When a queued note starts counting as stuck (ISO), so its status line updates on its own then. */
function staleAt(n: NoteRow): string | null {
  if (n.status !== "processing" || n.stage !== "queued" || !n.updatedAt) return null;
  const t = Date.parse(n.updatedAt);
  return Number.isFinite(t) ? new Date(t + STALE_QUEUED_MS).toISOString() : null;
}

/** The row's status line; re-renders on its own while a `resumeAt` is ahead. */
function NoteStatus({ note, timeZone, locale }: { note: NoteRow; timeZone?: string; locale?: string }) {
  const now = useNow(note.resumeAt ?? staleAt(note));
  const status = statusOf(note, { now, timeZone, locale });
  return (
    <span
      className={cn(
        status.tone === "error" && "text-destructive",
        status.tone === "warn" && "text-amber-600 dark:text-amber-400",
        status.tone === "busy" && "animate-pulse",
      )}
    >
      {status.text}
    </span>
  );
}

/** Retry; for an indexing (embedding) limit it stays disabled until `resumeAt`. */
function RetryButton({ note, retrying, onRetry }: { note: NoteRow; retrying: boolean; onRetry: (id: string) => void }) {
  const now = useNow(isEmbeddingLimit(note) ? note.resumeAt : null);
  const blocked = isEmbeddingLimit(note) && pendingResume(note, now) !== null;
  return (
    <Button variant="outline" size="sm" disabled={retrying || blocked} onClick={() => onRetry(note._id)}>
      {retrying ? "Retrying\u2026" : "Retry"}
    </Button>
  );
}

export function NoteList({
  notes,
  onDelete,
  onRetry,
  retryingId = null,
  focusId = null,
  timeZone,
  locale,
}: {
  notes: NoteRow[];
  onDelete: (id: string) => void;
  onRetry?: (id: string) => void;
  retryingId?: string | null;
  focusId?: string | null;
  /** Tests pin these; reset times use the browser's zone and locale otherwise. */
  timeZone?: string;
  locale?: string;
}) {
  const prefersReducedMotion = useReducedMotion();
  const rowRefs = useRef(new Map<string, HTMLElement>());
  const scrolledTo = useRef<string | null>(null);
  const focusPresent = !!focusId && notes.some((n) => n._id === focusId);
  // In-row delete confirmation: focus moves to its Cancel, and back to the
  // row's Delete button when it closes without the row going away.
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const deleteButtons = useRef(new Map<string, HTMLButtonElement>());
  const cancelButton = useRef<HTMLButtonElement | null>(null);
  const restoreFocusTo = useRef<string | null>(null);

  useEffect(() => {
    if (confirmingId) {
      cancelButton.current?.focus();
    } else if (restoreFocusTo.current) {
      deleteButtons.current.get(restoreFocusTo.current)?.focus();
      restoreFocusTo.current = null;
    }
  }, [confirmingId]);

  // Bring the note opened from a chat citation (/notes?focus=<id>) into view once.
  useEffect(() => {
    if (!focusId || !focusPresent || scrolledTo.current === focusId) return;
    scrolledTo.current = focusId;
    rowRefs.current.get(focusId)?.scrollIntoView?.({
      block: "center",
      behavior: prefersReducedMotion ? "auto" : "smooth",
    });
  }, [focusId, focusPresent, prefersReducedMotion]);

  function closeConfirm(id: string) {
    restoreFocusTo.current = id;
    setConfirmingId(null);
  }

  function confirmDelete(id: string) {
    // If the delete fails the row stays, and focus returns to its Delete button.
    closeConfirm(id);
    onDelete(id);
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
                  {web ? (
                    <a
                      href={web.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      dir="auto"
                      className="block truncate font-medium underline-offset-2 hover:underline"
                    >
                      {note.title}
                    </a>
                  ) : (
                    <p className="truncate font-medium" dir="auto">
                      {note.title}
                    </p>
                  )}
                  <p className="flex min-w-0 flex-wrap items-center gap-x-1 text-sm text-muted-foreground">
                    {web ? (
                      <span className="truncate">{web.hostname}</span>
                    ) : (
                      <span>
                        {note.fileType.toUpperCase()} {"\u00b7"} {(note.sizeBytes / (1024 * 1024)).toFixed(1)}MB
                      </span>
                    )}
                    <span className="inline-flex items-center gap-x-1">
                      <span aria-hidden="true">{"\u00b7"}</span>
                      <NoteStatus note={note} timeZone={timeZone} locale={locale} />
                    </span>
                  </p>
                </div>
              </div>
              {confirmingId === note._id ? (
                <div
                  role="group"
                  aria-label={`Confirm deleting ${note.title}`}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      e.preventDefault();
                      closeConfirm(note._id);
                    }
                  }}
                  className="flex shrink-0 flex-wrap items-center justify-end gap-1"
                >
                  <span className="px-1 text-sm">Delete this note?</span>
                  <Button variant="destructive" size="sm" onClick={() => confirmDelete(note._id)}>
                    Delete
                  </Button>
                  <Button ref={cancelButton} variant="ghost" size="sm" onClick={() => closeConfirm(note._id)}>
                    Cancel
                  </Button>
                </div>
              ) : (
                <div className="flex shrink-0 items-center gap-1">
                  {canRetry(note) && onRetry && (
                    <RetryButton note={note} retrying={retryingId === note._id} onRetry={onRetry} />
                  )}
                  <Button
                    ref={(el: HTMLButtonElement | null) => {
                      if (el) deleteButtons.current.set(note._id, el);
                      else deleteButtons.current.delete(note._id);
                    }}
                    variant="ghost"
                    size="sm"
                    className="text-muted-foreground hover:text-destructive"
                    onClick={() => setConfirmingId(note._id)}
                  >
                    Delete
                  </Button>
                </div>
              )}
            </Card>
          </motion.div>
        );
      })}
    </div>
  );
}
