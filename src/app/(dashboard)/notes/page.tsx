"use client";

import { useCallback, useEffect, useState } from "react";
import { NoteUpload } from "@/components/notes/note-upload";
import { NoteList } from "@/components/notes/note-list";
import { Skeleton } from "@/components/ui/skeleton";
import { readCache, writeCache } from "@/lib/client-cache";

type Note = {
  _id: string;
  title: string;
  fileType: string;
  status: "processing" | "ready" | "failed";
  sizeBytes: number;
};

const CACHE_KEY = "api:/api/notes";
// A note's status flips server-side within seconds of upload; without
// polling the page showed "Processing…" until a manual reload.
const PROCESSING_POLL_MS = 2500;

export default function NotesPage() {
  // Seed from the session cache so revisiting this page paints the
  // last-known list instantly, then refresh in the background.
  const [notes, setNotesState] = useState<Note[]>(() => readCache<Note[]>(CACHE_KEY) ?? []);
  // Skeletons show only on the true first visit (nothing cached, fetch
  // still in flight) — never over already-painted cached data.
  const [loaded, setLoaded] = useState(() => readCache<Note[]>(CACHE_KEY) !== undefined);
  const [retryingId, setRetryingId] = useState<string | null>(null);

  const setNotes = useCallback((next: Note[] | ((prev: Note[]) => Note[])) => {
    setNotesState((prev) => writeCache(CACHE_KEY, typeof next === "function" ? next(prev) : next));
  }, []);

  const loadNotes = useCallback(async () => {
    const res = await fetch("/api/notes");
    const body = await res.json();
    setNotes(body.notes ?? []);
    setLoaded(true);
  }, [setNotes]);

  useEffect(() => {
    loadNotes();
  }, [loadNotes]);

  // While anything is processing, poll so statuses flip to Ready/Failed live.
  const hasProcessing = notes.some((n) => n.status === "processing");
  useEffect(() => {
    if (!hasProcessing) return;
    const timer = setInterval(loadNotes, PROCESSING_POLL_MS);
    return () => clearInterval(timer);
  }, [hasProcessing, loadNotes]);

  async function handleDelete(id: string) {
    await fetch(`/api/notes/${id}`, { method: "DELETE" });
    setNotes((prev) => prev.filter((n) => n._id !== id));
  }

  async function handleRetry(id: string) {
    setRetryingId(id);
    try {
      const res = await fetch(`/api/notes/${id}/retry`, { method: "POST" });
      const body = await res.json();
      if (res.ok && body.note) {
        setNotes((prev) => prev.map((n) => (n._id === id ? { ...n, status: body.note.status } : n)));
      }
    } finally {
      setRetryingId(null);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-semibold">Notes</h1>
      <NoteUpload onUploaded={(note) => setNotes((prev) => [note as Note, ...prev])} />
      {!loaded && notes.length === 0 ? (
        <div className="flex flex-col gap-2">
          <Skeleton className="h-[74px] w-full" />
          <Skeleton className="h-[74px] w-full" />
          <Skeleton className="h-[74px] w-full" />
        </div>
      ) : (
        <NoteList notes={notes} onDelete={handleDelete} onRetry={handleRetry} retryingId={retryingId} />
      )}
    </div>
  );
}
