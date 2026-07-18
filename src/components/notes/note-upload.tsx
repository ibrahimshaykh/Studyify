"use client";

import { useState } from "react";
import { UploadCloud } from "lucide-react";
import { TentacleLoader } from "@/components/ui/tentacle-loader";
import { cn } from "@/lib/utils";

type UploadedNote = { _id: string; title: string; status: string };

export function NoteUpload({ onUploaded }: { onUploaded: (note: UploadedNote) => void }) {
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [dragging, setDragging] = useState(false);

  async function uploadFile(file: File) {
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
    }
  }

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    await uploadFile(file);
    e.target.value = "";
  }

  function handleDrop(e: React.DragEvent) {
    e.preventDefault();
    setDragging(false);
    if (uploading) return;
    const file = e.dataTransfer.files?.[0];
    if (file) void uploadFile(file);
  }

  return (
    // The whole zone is the <label> for the (visually hidden) file input
    // nested inside it, so clicking anywhere opens the picker and dropping a
    // file anywhere works. Deliberately NO htmlFor here: combining htmlFor
    // with nesting double-associates the label and input, and the label's
    // click-forwarding then re-fires through the bubbling input click --
    // Chrome queued dozens of file-dialog opens per click (captured live:
    // 79 pending choosers), which is why the picker took minutes to appear.
    <label
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={handleDrop}
      className={cn(
        "group relative flex cursor-pointer flex-col items-center justify-center gap-2 overflow-hidden rounded-2xl border-2 border-dashed p-10 text-center transition-colors duration-200",
        dragging
          ? "border-accent-from bg-accent/50"
          : "border-border bg-card/60 hover:border-accent-from hover:bg-accent/30",
        uploading && "pointer-events-none opacity-70",
      )}
    >
      {/* Soft accent glow that breathes in on hover/drag. */}
      <span
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_0%,var(--color-accent-glow),transparent_60%)] transition-opacity duration-300",
          dragging ? "opacity-60" : "opacity-0 group-hover:opacity-40",
        )}
      />
      <UploadCloud
        className={cn(
          "relative h-8 w-8 text-muted-foreground transition-all duration-200 group-hover:-translate-y-0.5 group-hover:text-foreground",
          dragging && "-translate-y-0.5 text-foreground",
        )}
      />
      <span className="relative text-sm font-semibold">Upload a note</span>
      <span className="relative text-xs text-muted-foreground">
        Drag &amp; drop or click — PDF, PPTX, DOCX, TXT, or images
      </span>
      <input
        id="note-file"
        type="file"
        accept=".pdf,.pptx,.docx,.txt,.jpg,.jpeg,.png,.webp"
        onChange={handleFileChange}
        disabled={uploading}
        className="sr-only"
      />
      {uploading && <TentacleLoader label="Uploading" className="relative" />}
      {error && <p className="relative text-sm text-destructive">{error}</p>}
    </label>
  );
}
