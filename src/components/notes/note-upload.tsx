"use client";

import { useState } from "react";
import { Card } from "@/components/ui/card";

type UploadedNote = { _id: string; title: string; status: string };

export function NoteUpload({ onUploaded }: { onUploaded: (note: UploadedNote) => void }) {
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;

    setError(null);
    setUploading(true);
    try {
      const formData = new FormData();
      formData.set("file", file);
      const res = await fetch("/api/notes", { method: "POST", body: formData });
      const body = await res.json();
      if (!res.ok) {
        setError(body.message ?? "Upload failed.");
        return;
      }
      onUploaded(body.note);
    } finally {
      setUploading(false);
      e.target.value = "";
    }
  }

  return (
    <Card className="p-6">
      <label htmlFor="note-file" className="block text-sm font-medium">
        Upload a note
      </label>
      <input
        id="note-file"
        type="file"
        accept=".pdf,.pptx,.docx,.txt,.jpg,.jpeg,.png,.webp"
        onChange={handleFileChange}
        disabled={uploading}
        className="mt-2 block w-full text-sm"
      />
      {uploading && <p className="mt-2 text-sm text-muted-foreground">Uploading…</p>}
      {error && <p className="mt-2 text-sm text-destructive">{error}</p>}
    </Card>
  );
}
