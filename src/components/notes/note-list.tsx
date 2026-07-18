"use client";

import { motion, useReducedMotion } from "framer-motion";
import { FileText, FolderOpen } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type Note = {
  _id: string;
  title: string;
  fileType: string;
  status: "processing" | "ready" | "failed";
  sizeBytes: number;
};

const STATUS_LABEL: Record<Note["status"], string> = {
  processing: "Processing…",
  ready: "Ready",
  failed: "Failed",
};

export function NoteList({
  notes,
  onDelete,
  onRetry,
  retryingId = null,
}: {
  notes: Note[];
  onDelete: (id: string) => void;
  onRetry?: (id: string) => void;
  retryingId?: string | null;
}) {
  const prefersReducedMotion = useReducedMotion();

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
          Upload your first note above — it becomes searchable, summarizable, and quizzable.
        </p>
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      {notes.map((note, i) => (
        <motion.div
          key={note._id}
          initial={prefersReducedMotion ? false : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3, ease: "easeOut", delay: Math.min(i * 0.05, 0.4) }}
        >
          <Card className="group relative flex flex-row items-center justify-between gap-3 overflow-hidden p-4 transition-transform duration-200 hover:-translate-y-0.5">
            <span
              aria-hidden="true"
              className="absolute inset-x-0 top-0 h-0.5 bg-accent-gradient opacity-0 transition-opacity duration-200 group-hover:opacity-100"
            />
            <div className="flex min-w-0 items-center gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-border bg-background/50 text-muted-foreground transition-colors duration-200 group-hover:text-foreground">
                <FileText className="h-5 w-5" />
              </span>
              <div className="min-w-0">
                <p className="truncate font-medium">{note.title}</p>
                <p
                  className={cn(
                    "text-sm",
                    note.status === "failed" ? "text-destructive" : "text-muted-foreground",
                    note.status === "processing" && "animate-pulse",
                  )}
                >
                  {note.fileType.toUpperCase()} · {(note.sizeBytes / (1024 * 1024)).toFixed(1)}MB ·{" "}
                  {STATUS_LABEL[note.status]}
                </p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {note.status === "failed" && onRetry && (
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
                onClick={() => onDelete(note._id)}
              >
                Delete
              </Button>
            </div>
          </Card>
        </motion.div>
      ))}
    </div>
  );
}
