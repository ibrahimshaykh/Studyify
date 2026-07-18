"use client";

import { useCallback, useEffect, useState } from "react";
import { NoteUpload } from "@/components/notes/note-upload";
import { NoteList } from "@/components/notes/note-list";

type Note = {
  _id: string;
  title: string;
  fileType: string;
  status: "processing" | "ready" | "failed";
  sizeBytes: number;
};

export default function NotesPage() {
  const [notes, setNotes] = useState<Note[]>([]);
  const [retryingId, setRetryingId] = useState<string | null>(null);

  const loadNotes = useCallback(async () => {
    const res = await fetch("/api/notes");
    const body = await res.json();
    setNotes(body.notes ?? []);
  }, []);

  useEffect(() => {
    loadNotes();
  }, [loadNotes]);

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
      <NoteList notes={notes} onDelete={handleDelete} onRetry={handleRetry} retryingId={retryingId} />
    </div>
  );
}
