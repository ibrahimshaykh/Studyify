"use client";

import { useCallback, useEffect, useState } from "react";
import { SummaryCard } from "@/components/summaries/summary-card";
import { Button } from "@/components/ui/button";
import { downloadSummaryPdf } from "@/lib/summaries/pdf";
import { downloadSummaryCsv } from "@/lib/summaries/csv";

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
  const [notes, setNotes] = useState<Note[]>([]);
  const [summaries, setSummaries] = useState<Summary[]>([]);
  const [generatingNoteId, setGeneratingNoteId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [notesRes, summariesRes] = await Promise.all([fetch("/api/notes"), fetch("/api/summaries")]);
    const notesBody = await notesRes.json();
    const summariesBody = await summariesRes.json();
    setNotes(notesBody.notes ?? []);
    setSummaries(summariesBody.summaries ?? []);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function generateSummary(noteId: string) {
    setError(null);
    setGeneratingNoteId(noteId);
    try {
      const res = await fetch(`/api/notes/${noteId}/summary`, { method: "POST" });
      const body = await res.json();
      if (!res.ok) {
        setError(body.message ?? "Could not generate summary.");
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
  const notesWithNames = summaries.map((s) => ({
    ...s,
    noteName: s.noteName ?? notes.find((n) => n._id === s.noteId)?.title,
  }));

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-semibold">Summaries</h1>
      {error && <p className="text-sm text-destructive">{error}</p>}

      <div className="flex flex-col gap-2">
        <h2 className="text-sm font-medium text-muted-foreground">Generate a summary</h2>
        <div className="flex flex-wrap gap-2">
          {notes
            .filter((n) => n.status === "ready" && !summarizedNoteIds.has(n._id))
            .map((note) => (
              <Button
                key={note._id}
                variant="outline"
                size="sm"
                disabled={generatingNoteId === note._id}
                onClick={() => generateSummary(note._id)}
              >
                {generatingNoteId === note._id ? "Generating…" : note.title}
              </Button>
            ))}
        </div>
      </div>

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
    </div>
  );
}
