"use client";

import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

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
}: {
  notes: Note[];
  onDelete: (id: string) => void;
}) {
  if (notes.length === 0) {
    return <p className="text-sm text-muted-foreground">No notes yet — upload one to get started.</p>;
  }

  return (
    <div className="flex flex-col gap-2">
      {notes.map((note) => (
        <Card key={note._id} className="flex items-center justify-between p-4">
          <div>
            <p className="font-medium">{note.title}</p>
            <p className="text-sm text-muted-foreground">
              {note.fileType.toUpperCase()} · {(note.sizeBytes / (1024 * 1024)).toFixed(1)}MB ·{" "}
              {STATUS_LABEL[note.status]}
            </p>
          </div>
          <Button variant="ghost" size="sm" onClick={() => onDelete(note._id)}>
            Delete
          </Button>
        </Card>
      ))}
    </div>
  );
}
