"use client";

import { useCallback, useEffect, useState } from "react";
import { ScrollText, Sparkles } from "lucide-react";
import { SummaryCard } from "@/components/summaries/summary-card";
import { BorderBeam } from "@/components/magicui/border-beam";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { GeneratingIndicator } from "@/components/ui/generating-indicator";
import { Skeleton } from "@/components/ui/skeleton";
import { downloadSummaryPdf } from "@/lib/summaries/pdf";
import { downloadSummaryCsv } from "@/lib/summaries/csv";
import { readCache, writeCache } from "@/lib/client-cache";
import { LimitNotice, limitFromErrorBody, type LimitInfo } from "@/components/chat/limit-notice";

type Note = { _id: string; title: string; status: "processing" | "ready" | "failed" };
type Summary = {
  _id: string;
  noteId: string;
  noteName?: string;
  content: string;
  updatedAt: string;
  truncated?: boolean;
};

export default function SummariesPage() {
  // Seeded from the session cache so revisits paint instantly, refreshed in
  // the background by load().
  const [notes, setNotes] = useState<Note[]>(() => readCache<Note[]>("api:/api/notes") ?? []);
  const [summaries, setSummariesState] = useState<Summary[]>(
    () => readCache<Summary[]>("api:/api/summaries") ?? []
  );
  const [generatingNoteId, setGeneratingNoteId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // A reached limit (the daily AI allowance) is shown as a notice instead of error text.
  const [limit, setLimit] = useState<LimitInfo | null>(null);
  // Skeletons show only on the true first visit (nothing cached yet).
  const [loaded, setLoaded] = useState(() => readCache<Summary[]>("api:/api/summaries") !== undefined);

  const setSummaries = useCallback((next: Summary[] | ((prev: Summary[]) => Summary[])) => {
    setSummariesState((prev) =>
      writeCache("api:/api/summaries", typeof next === "function" ? next(prev) : next)
    );
  }, []);

  const load = useCallback(async () => {
    const [notesRes, summariesRes] = await Promise.all([fetch("/api/notes"), fetch("/api/summaries")]);
    const notesBody = await notesRes.json();
    const summariesBody = await summariesRes.json();
    setNotes(writeCache("api:/api/notes", notesBody.notes ?? []));
    setSummaries(summariesBody.summaries ?? []);
    setLoaded(true);
  }, [setSummaries]);

  useEffect(() => {
    load();
  }, [load]);

  async function generateSummary(noteId: string) {
    setError(null);
    setLimit(null);
    setGeneratingNoteId(noteId);
    try {
      const res = await fetch(`/api/notes/${noteId}/summary`, { method: "POST" });
      const body = await res.json();
      if (!res.ok) {
        const reached = limitFromErrorBody(body);
        if (reached) setLimit(reached);
        else setError(body.message ?? "Could not generate summary.");
        return;
      }
      await load();
    } finally {
      setGeneratingNoteId(null);
    }
  }

  async function deleteSummary(id: string) {
    await fetch(`/api/summaries/${id}`, { method: "DELETE" });
    setSummaries((prev) => prev.filter((s) => s._id !== id));
  }

  const summarizedNoteIds = new Set(summaries.map((s) => s.noteId));
  const readyNotes = notes.filter((n) => n.status === "ready" && !summarizedNoteIds.has(n._id));
  const notesWithNames = summaries.map((s) => ({
    ...s,
    noteName: s.noteName ?? notes.find((n) => n._id === s.noteId)?.title,
  }));

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-semibold">Summaries</h1>
      {error && <p className="text-sm text-destructive">{error}</p>}
      {limit && <LimitNotice limit={limit} />}

      <Card className="relative flex flex-col gap-3 overflow-hidden p-5">
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_15%_0%,var(--color-accent-glow),transparent_55%)] opacity-25"
        />
        <div className="relative flex items-center gap-2">
          <Sparkles aria-hidden="true" className="h-4 w-4 text-accent-from" />
          <h2 className="text-sm font-semibold">Generate a summary</h2>
        </div>
        <div className="relative flex flex-wrap gap-2">
          {readyNotes.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {notes.length === 0
                ? "Upload a note first, then come back here to generate a summary from it."
                : notes.every((n) => n.status !== "ready")
                  ? "Your notes are still processing — summaries will be available once they're ready."
                  : "Every ready note already has a summary — upload another note to keep going."}
            </p>
          ) : (
            readyNotes.map((note) => (
              <Button
                key={note._id}
                size="sm"
                disabled={generatingNoteId === note._id}
                onClick={() => generateSummary(note._id)}
                className="rounded-full bg-accent-gradient text-white hover:opacity-90"
              >
                {generatingNoteId === note._id ? "Generating…" : note.title}
              </Button>
            ))
          )}
        </div>
        {generatingNoteId && (
          <GeneratingIndicator
            label={`Summarizing ${notes.find((n) => n._id === generatingNoteId)?.title ?? "your note"}`}
            hint="The AI is reading your note and distilling the key points — this usually takes 10–20 seconds."
          />
        )}
        {/* Beam colors come from --color-accent-from/-to (theme tokens). */}
        <BorderBeam />
      </Card>

      {!loaded && notesWithNames.length === 0 ? (
        <div className="flex flex-col gap-3">
          <Skeleton className="h-40 w-full" />
          <Skeleton className="h-40 w-full" />
        </div>
      ) : notesWithNames.length === 0 ? (
        <Card className="relative flex flex-col items-center gap-2 overflow-hidden p-10 text-center">
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_0%,var(--color-accent-glow),transparent_60%)] opacity-30"
          />
          <ScrollText aria-hidden="true" className="relative h-8 w-8 text-muted-foreground" />
          <p className="relative font-semibold">No summaries yet</p>
          <p className="relative max-w-sm text-sm text-muted-foreground">
            Pick a note above and Studify will distill it into a summary you can export as PDF or CSV.
          </p>
        </Card>
      ) : (
        <div className="flex flex-col gap-3">
          {notesWithNames.map((summary) => (
            <SummaryCard
              key={summary._id}
              summary={summary}
              onDownloadPdf={downloadSummaryPdf}
              onDownloadCsv={downloadSummaryCsv}
              onDelete={deleteSummary}
              onRegenerate={generateSummary}
              isRegenerating={generatingNoteId === summary.noteId}
            />
          ))}
        </div>
      )}
    </div>
  );
}
