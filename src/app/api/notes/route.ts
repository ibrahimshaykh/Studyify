import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { z } from "zod";
import { connectDB } from "@/lib/db";
import { Note } from "@/models/note.model";
import { createNoteFromBlobSchema } from "@/lib/validators/note.schema";
import { head, del, BlobNotFoundError } from "@vercel/blob";
import { checkNotePathname, isBlobStoreUrl } from "@/lib/blob-path";
import { notesRatelimit } from "@/lib/rate-limit";
import { rateLimitedResponse } from "@/lib/rate-limited";
import { inngest, NOTE_INGEST_REQUESTED } from "@/inngest/client";
import { MAX_FILE_SIZE, MAX_USER_STORAGE_BYTES } from "@/lib/constants";
import { INGEST_ERROR_MESSAGES } from "@/lib/rag/types";

function errorJson(code: string, message: string, status: number) {
  return NextResponse.json({ error: { code, message } }, { status });
}

/** Filename without its final extension, trimmed and capped for the Note title. */
function titleFromName(name: string): string {
  const i = name.lastIndexOf(".");
  const base = i > 0 ? name.slice(0, i) : name;
  return base.trim().slice(0, 200) || name.trim().slice(0, 200);
}

export async function POST(request: Request) {
  const { userId } = await auth();
  if (!userId) return errorJson("UNAUTHORIZED", "Unauthorized", 401);

  const { success, reset } = await notesRatelimit.limit(userId);
  if (!success) return rateLimitedResponse("You've uploaded a lot of files.", reset);

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return errorJson("INVALID_JSON", "Request body must be valid JSON.", 400);
  }

  const parsed = createNoteFromBlobSchema.safeParse(raw);
  if (!parsed.success) {
    return errorJson("INVALID_BODY", "Invalid upload details.", 400);
  }
  // Only the pathname is trusted (it is bound to the upload token). The client's
  // blobUrl and size are ignored: the real URL and size come from head().
  const { pathname, name } = parsed.data;

  const policy = checkNotePathname(pathname, userId);
  if ("error" in policy) {
    return policy.error === "FORBIDDEN"
      ? errorJson("FORBIDDEN", "That file doesn't belong to you.", 403)
      : errorJson("UNSUPPORTED_FILE", "Only PDF, PowerPoint, Word, image, text, and CSV files are allowed.", 400);
  }

  let blob: Awaited<ReturnType<typeof head>>;
  try {
    blob = await head(pathname);
  } catch (err) {
    if (err instanceof BlobNotFoundError) {
      return errorJson("BLOB_NOT_FOUND", "We couldn't find that upload. Please try again.", 400);
    }
    console.error("[notes] blob head failed:", err);
    return errorJson("BLOB_UNAVAILABLE", "Couldn't verify the upload. Please try again.", 500);
  }
  if (blob.pathname !== pathname || !isBlobStoreUrl(blob.url)) {
    return errorJson("FORBIDDEN", "That file doesn't belong to you.", 403);
  }

  await connectDB();

  // Idempotent: a retried request for a blob that already has a note returns
  // that note. The blob belongs to it, so it must never be discarded here.
  const already = await Note.findOne({ userId, storageKey: blob.url });
  if (already) {
    const { extractedText: _x, ...safeExisting } = already.toObject();
    void _x;
    return NextResponse.json({ note: safeExisting });
  }

  // Past this point the blob exists and is the caller's: clean it up on rejection.
  const discardBlob = async () => {
    try {
      await del(blob.url);
    } catch (err) {
      console.error("[notes] failed to delete orphaned blob:", err);
    }
  };

  if (blob.size > MAX_FILE_SIZE) {
    await discardBlob();
    return errorJson("FILE_TOO_LARGE", "Files must be 50MB or smaller.", 413);
  }

  const existing = await Note.find({ userId }).select("sizeBytes");
  const used = existing.reduce((sum, n) => sum + n.sizeBytes, 0);
  if (used + blob.size > MAX_USER_STORAGE_BYTES) {
    await discardBlob();
    const limitMb = Math.round(MAX_USER_STORAGE_BYTES / (1024 * 1024));
    return errorJson(
      "STORAGE_LIMIT",
      `You've reached your ${limitMb}MB storage limit. Delete some files and try again.`,
      413
    );
  }

  const note = await Note.create({
    userId,
    title: titleFromName(name),
    storageKey: blob.url,
    fileType: policy.fileType,
    sizeBytes: blob.size,
    sourceType: "file",
    status: "processing",
    stage: "queued",
  });

  try {
    await inngest.send({
      name: NOTE_INGEST_REQUESTED,
      data: { noteId: note._id.toString(), userId, reason: "created" },
    });
  } catch {
    note.status = "failed";
    note.errorCode = "INTERNAL";
    note.errorMessage = INGEST_ERROR_MESSAGES.INTERNAL;
    await note.save();
    await discardBlob();
    return errorJson("QUEUE_FAILED", "Failed to queue note processing. Please try uploading again.", 500);
  }

  const { extractedText: _omit, ...safeNote } =
    typeof note.toObject === "function" ? note.toObject() : (note as unknown as Record<string, unknown>);
  void _omit;
  return NextResponse.json({ note: safeNote }, { status: 201 });
}

const DEFAULT_LIMIT = 20;
const listQuerySchema = z.object({
  page: z.coerce.number().int().min(1).catch(1),
  limit: z.coerce.number().int().min(1).max(50).catch(DEFAULT_LIMIT),
});

export async function GET(request: Request) {
  const { userId } = await auth();
  if (!userId) return errorJson("UNAUTHORIZED", "Unauthorized", 401);

  await connectDB();

  const { searchParams } = new URL(request.url);
  const { page, limit } = listQuerySchema.parse({
    page: searchParams.get("page") ?? undefined,
    limit: searchParams.get("limit") ?? undefined,
  });

  // Fetch one extra row to learn whether another page exists.
  const rows = await Note.find({ userId })
    .select("-extractedText")
    .sort({ createdAt: -1 })
    .skip((page - 1) * limit)
    .limit(limit + 1);

  return NextResponse.json({ notes: rows.slice(0, limit), page, hasMore: rows.length > limit });
}
