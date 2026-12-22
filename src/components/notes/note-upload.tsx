"use client";

import { useRef, useState } from "react";
import { UploadCloud } from "lucide-react";
import { upload } from "@vercel/blob/client";
import { useAuth } from "@clerk/nextjs";
import { validateNoteFile } from "@/lib/validators/note.schema";
import { cn } from "@/lib/utils";
import { LimitNotice, limitFromErrorBody, type LimitInfo } from "@/components/chat/limit-notice";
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

type UploadItem = {
  id: number;
  name: string;
  state: "waiting" | "uploading" | "failed";
  progress: number;
  error?: string;
  /** The upload limit was reached: shown with its reset time instead of `error`. */
  limit?: LimitInfo;
};

type Failure = { error: string; limit?: LimitInfo };

const UPLOADS_LIMIT_MESSAGE = "You've uploaded a lot of files.";
const UPLOADS_UNAVAILABLE_MESSAGE = "Uploads are temporarily unavailable. Please try again in a moment.";

type QuotaCheck = { status: "ok" } | { status: "exhausted"; limit: LimitInfo } | { status: "unavailable" };

/**
 * The upload limit, read without consuming it. upload() hides the token route's 429 body, so this is
 * how the student sees when they can upload again -- and, when the server reports its own outage
 * (SERVICE_UNAVAILABLE), how an honest "try again" message is shown instead of letting the upload
 * proceed into upload()'s opaque failure, which would otherwise look like a quota or file-type refusal.
 * Any other failure to check (a client-side network blip, an unexpected status) still lets the upload
 * go ahead: the server still enforces the real limit either way.
 */
async function checkUploadQuota(): Promise<QuotaCheck> {
  try {
    const res = await fetch("/api/notes/upload-quota");
    if (!res.ok) {
      if (res.status === 503) {
        const body = (await res.json().catch(() => null)) as { error?: { code?: unknown } } | null;
        if (body?.error?.code === "SERVICE_UNAVAILABLE") return { status: "unavailable" };
      }
      return { status: "ok" };
    }
    const body = (await res.json()) as { remaining?: unknown; resetAt?: unknown };
    if (typeof body.remaining !== "number" || body.remaining > 0) return { status: "ok" };
    const resetAt = typeof body.resetAt === "string" && Number.isFinite(Date.parse(body.resetAt)) ? body.resetAt : undefined;
    return { status: "exhausted", limit: { scope: "user", message: UPLOADS_LIMIT_MESSAGE, ...(resetAt ? { resetAt } : {}) } };
  } catch {
    return { status: "ok" };
  }
}

export function NoteUpload({ onUploaded }: { onUploaded: (note: NoteRow) => void }) {
  const { userId } = useAuth();
  // One entry per file of the current batch; files that upload fine drop out.
  const [items, setItems] = useState<UploadItem[]>([]);
  const [dragging, setDragging] = useState(false);
  const nextId = useRef(0);
  const uploading = items.some((i) => i.state !== "failed");

  const update = (id: number, patch: Partial<UploadItem>) =>
    setItems((prev) => prev.map((i) => (i.id === id ? { ...i, ...patch } : i)));

  /** Uploads and registers one file; returns the failure, or null on success. */
  async function uploadOne(file: File, id: number): Promise<Failure | null> {
    const check = validateNoteFile({ name: file.name, type: file.type, size: file.size });
    if (!check.valid) return { error: check.error };
    if (!userId) return { error: "Still signing you in. Please try again in a moment." };
    const quota = await checkUploadQuota();
    if (quota.status === "exhausted") return { error: UPLOADS_LIMIT_MESSAGE, limit: quota.limit };
    if (quota.status === "unavailable") return { error: UPLOADS_UNAVAILABLE_MESSAGE };

    update(id, { state: "uploading", progress: 0 });
    let blob: Awaited<ReturnType<typeof upload>>;
    try {
      blob = await upload(blobPathname(userId, file), file, {
        access: "public",
        handleUploadUrl: "/api/notes/upload",
        onUploadProgress: ({ percentage }) => update(id, { progress: Math.round(percentage) }),
      });
    } catch (err) {
      return { error: err instanceof Error && /client token/i.test(err.message) ? REFUSED : UPLOAD_FAILED };
    }

    try {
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
        const message: string = body.error?.message ?? "Upload failed. Please try again.";
        const limit = res.status === 429 ? limitFromErrorBody(body) : null;
        return limit ? { error: message, limit } : { error: message };
      }
      onUploaded(body.note);
      return null;
    } catch {
      return { error: UPLOAD_FAILED };
    }
  }

  /** One file at a time, in order; a failure is shown on its own row and the rest carry on. */
  async function uploadFiles(files: File[]) {
    if (files.length === 0 || uploading) return;
    const batch: UploadItem[] = files.map((f) => ({
      id: nextId.current++,
      name: f.name,
      state: "waiting",
      progress: 0,
    }));
    setItems(batch);
    for (let i = 0; i < files.length; i++) {
      const id = batch[i].id;
      const failure = await uploadOne(files[i], id);
      if (failure) update(id, { state: "failed", ...failure });
      else setItems((prev) => prev.filter((it) => it.id !== id));
    }
  }

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    void uploadFiles(files);
  }

  function handleDrop(e: React.DragEvent) {
    e.preventDefault();
    setDragging(false);
    void uploadFiles(Array.from(e.dataTransfer.files ?? []));
  }

  // The whole zone is the <label> for the (visually hidden) file input
  // nested inside it, so clicking anywhere opens the picker and dropping a
  // file anywhere works. Deliberately NO htmlFor here: combining htmlFor
  // with nesting double-associates the label and input, and the label's
  // click-forwarding then re-fires through the bubbling input click --
  // Chrome queued dozens of file-dialog opens per click (captured live:
  // 79 pending choosers), which is why the picker took minutes to appear.
  return (
    <div className="flex flex-col gap-2">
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
          Drag &amp; drop or click: PDF, PPTX, DOCX, TXT, CSV, or images (up to 50MB each)
        </span>
        <input
          id="note-file"
          type="file"
          multiple
          accept={ACCEPT.join(",")}
          onChange={handleFileChange}
          disabled={uploading}
          className="sr-only"
        />
      </label>
      {items.length > 0 && (
        <ul aria-label="Uploads" className="flex flex-col gap-1.5">
          {items.map((item) => (
            <li
              key={item.id}
              className="flex items-center gap-3 rounded-lg border border-border bg-card/60 px-3 py-2 text-sm"
            >
              {item.state === "failed" && item.limit ? (
                <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                  <span className="truncate font-medium" dir="auto">
                    {item.name}
                  </span>
                  <LimitNotice limit={item.limit} />
                </div>
              ) : item.state === "failed" ? (
                <p role="alert" className="min-w-0 flex-1 text-destructive">
                  <span className="font-medium" dir="auto">
                    {item.name}
                  </span>
                  {": "}
                  {item.error}
                </p>
              ) : (
                <>
                  <span className="min-w-0 flex-1 truncate" dir="auto">
                    {item.name}
                  </span>
                  {item.state === "waiting" ? (
                    <span className="text-xs text-muted-foreground">{"Waiting…"}</span>
                  ) : (
                    <>
                      <span
                        role="progressbar"
                        aria-label={`Uploading ${item.name}`}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={item.progress}
                        className="h-1.5 w-24 overflow-hidden rounded-full bg-border sm:w-40"
                      >
                        <span
                          className="block h-full rounded-full bg-accent-gradient transition-[width] duration-200"
                          style={{ width: `${item.progress}%` }}
                        />
                      </span>
                      <span className="w-10 text-right text-xs tabular-nums text-muted-foreground">
                        {item.progress}%
                      </span>
                    </>
                  )}
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
