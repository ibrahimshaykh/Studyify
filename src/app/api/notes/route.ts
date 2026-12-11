import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { z } from "zod";
import { connectDB } from "@/lib/db";
import { Note } from "@/models/note.model";
import { createNoteFromBlobSchema, validateNoteFile } from "@/lib/validators/note.schema";
import { notesRatelimit } from "@/lib/rate-limit";
import { inngest, NOTE_INGEST_REQUESTED } from "@/inngest/client";
import { MAX_USER_STORAGE_BYTES } from "@/lib/constants";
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

/** The pathname component of a blob URL, decoded, without the leading slash. */
function blobUrlPathname(blobUrl: string): string | null {
  try {
    return decodeURIComponent(new URL(blobUrl).pathname.replace(/^\//, ""));
  } catch {
    return null;
  }
}

export async function POST(request: Request) {
  const { userId } = await auth();
  if (!userId) return errorJson("UNAUTHORIZED", "Unauthorized", 401);

  const { success } = await notesRatelimit.limit(userId);
  if (!success) {
    return errorJson("RATE_LIMITED", "Too many uploads. Please wait a few minutes and try again.", 429);
  }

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
  const { blobUrl, pathname, name, size, contentType } = parsed.data;

  // The blob must live under the caller's own prefix, and the URL must really
  // point at that pathname, so nobody can register another user's blob.
  if (!pathname.startsWith(`notes/${userId}/`) || blobUrlPathname(blobUrl) !== pathname) {
    return errorJson("FORBIDDEN", "That file doesn't belong to you.", 403);
  }

  // The extension of the name is authoritative; the client MIME is not trusted.
  const validation = validateNoteFile({ name, type: "", size });
  if (!validation.valid) return errorJson("UNSUPPORTED_FILE", validation.error, 400);
  void contentType;

  await connectDB();

  const existing = await Note.find({ userId }).select("sizeBytes");
  const used = existing.reduce((sum, n) => sum + n.sizeBytes, 0);
  if (used + size > MAX_USER_STORAGE_BYTES) {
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
    storageKey: blobUrl,
    fileType: validation.fileType,
    sizeBytes: size,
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
