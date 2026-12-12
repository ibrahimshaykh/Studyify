"use client";

import { useState } from "react";
import { UploadCloud } from "lucide-react";
import { upload } from "@vercel/blob/client";
import { useAuth } from "@clerk/nextjs";
import { validateNoteFile } from "@/lib/validators/note.schema";
import { cn } from "@/lib/utils";
import type { NoteRow } from "./note-list";

const ACCEPT = [".pdf", ".pptx", ".docx", ".txt", ".csv", ".jpg", ".jpeg", ".png", ".webp"];
const EXT_BY_MIME: Record<string, string> = {
  "application/pdf": ".pdf",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": ".pptx",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
  "text/plain": ".txt",
  "text/csv": ".csv",
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
};

// upload() reports every refusal from the token route as one generic BlobError,
// so the server's specific reason (rate limit, quota, type) can't be shown here.
const REFUSED = "Upload was refused (limit reached or file not allowed).";
const UPLOAD_FAILED = "Upload failed. Please check your connection and try again.";

/**
 * Blob pathname the token route accepts: `notes/<userId>/<one safe segment>`
 * with a supported extension. The original name is sent separately as the title.
 */
export function blobPathname(userId: string, file: { name: string; type: string }): string {
  const dot = file.name.lastIndexOf(".");
  const rawExt = dot > 0 ? file.name.slice(dot).toLowerCase() : "";
  const ext = ACCEPT.includes(rawExt) ? rawExt : (EXT_BY_MIME[file.type] ?? "");
  const base =
    (dot > 0 ? file.name.slice(0, dot) : file.name)
      .replace(/[^A-Za-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 100) || "note";
  return `notes/${userId}/${base}${ext}`;
}

export function NoteUpload({ onUploaded }: { onUploaded: (note: NoteRow) => void }) {
  const { userId } = useAuth();
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [dragging, setDragging] = useState(false);

  async function uploadFile(file: File) {
    setError(null);
    const check = validateNoteFile({ name: file.name, type: file.type, size: file.size });
    if (!check.valid) {
      setError(check.error);
      return;
    }
    if (!userId) {
      setError("Still signing you in. Please try again in a moment.");
      return;
    }

    setUploading(true);
    setProgress(0);
    try {
      let blob: Awaited<ReturnType<typeof upload>>;
      try {
        blob = await upload(blobPathname(userId, file), file, {
          access: "public",
          handleUploadUrl: "/api/notes/upload",
          onUploadProgress: ({ percentage }) => setProgress(Math.round(percentage)),
        });
      } catch (err) {
        setError(err instanceof Error && /client token/i.test(err.message) ? REFUSED : UPLOAD_FAILED);
        return;
      }

      const res = await fetch("/api/notes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          blobUrl: blob.url,
          pathname: blob.pathname,
          name: file.name.slice(0, 255),
          size: file.size,
          contentType: blob.contentType,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body.note) {
        setError(body.error?.message ?? "Upload failed. Please try again.");
        return;
      }
      onUploaded(body.note);
    } catch {
      setError(UPLOAD_FAILED);
    } finally {
      setUploading(false);
    }
  }

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const input = e.target;
    const file = input.files?.[0];
    if (!file) return;
    await uploadFile(file);
    input.value = "";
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
        uploading && "pointer-events-none opacity-80",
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
        Drag &amp; drop or click: PDF, PPTX, DOCX, TXT, CSV, or images (up to 50MB)
      </span>
      <input
        id="note-file"
        type="file"
        accept={ACCEPT.join(",")}
        onChange={handleFileChange}
        disabled={uploading}
        className="sr-only"
      />
      {uploading && (
        <span className="relative flex w-full max-w-xs items-center gap-3">
          <span
            role="progressbar"
            aria-label="Upload progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progress}
            className="h-1.5 flex-1 overflow-hidden rounded-full bg-border"
          >
            <span
              className="block h-full rounded-full bg-accent-gradient transition-[width] duration-200"
              style={{ width: `${progress}%` }}
            />
          </span>
          <span className="w-10 text-right text-xs tabular-nums text-muted-foreground">{progress}%</span>
        </span>
      )}
      {error && (
        <p role="alert" className="relative text-sm text-destructive">
          {error}
        </p>
      )}
    </label>
  );
}
