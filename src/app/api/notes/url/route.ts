import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { connectDB } from "@/lib/db";
import { Note } from "@/models/note.model";
import { addUrlNoteSchema } from "@/lib/validators/note.schema";
import { urlNotesRatelimit } from "@/lib/rate-limit";
import { rateLimitedResponse } from "@/lib/rate-limited";
import { inngest, NOTE_INGEST_REQUESTED } from "@/inngest/client";
import { assertFetchableUrl } from "@/lib/net/ip-policy";
import { IngestError } from "@/lib/rag/errors";
import { INGEST_ERROR_MESSAGES } from "@/lib/rag/types";

const DEDUPE_WINDOW_MS = 10 * 60 * 1000;

function errorJson(code: string, message: string, status: number) {
  return NextResponse.json({ error: { code, message } }, { status });
}

function withoutText(note: { toObject: () => Record<string, unknown> }) {
  const { extractedText: _omit, ...safe } = note.toObject();
  void _omit;
  return safe;
}

export async function POST(request: Request) {
  const { userId } = await auth();
  if (!userId) return errorJson("UNAUTHORIZED", "Unauthorized", 401);

  const { success, reset } = await urlNotesRatelimit.limit(userId);
  if (!success) return rateLimitedResponse("You've added a lot of links.", reset);

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return errorJson("INVALID_JSON", "Request body must be valid JSON.", 400);
  }
  const parsed = addUrlNoteSchema.safeParse(raw);
  if (!parsed.success) return errorJson("INVALID_BODY", "Please provide a link.", 400);

  let url: URL;
  try {
    url = assertFetchableUrl(parsed.data.url);
  } catch (err) {
    if (err instanceof IngestError) {
      return errorJson(err.code, INGEST_ERROR_MESSAGES[err.code], 400);
    }
    throw err;
  }
  const href = url.href;

  await connectDB();

  const recent = await Note.findOne({
    userId,
    sourceType: "url",
    storageKey: href,
    createdAt: { $gte: new Date(Date.now() - DEDUPE_WINDOW_MS) },
  });
  if (recent) return NextResponse.json({ note: withoutText(recent) });

  // The page itself is fetched later, during ingestion — never in this route.
  const note = await Note.create({
    userId,
    title: url.hostname,
    storageKey: href,
    sourceUrl: href,
    sourceType: "url",
    fileType: "html",
    sizeBytes: 0,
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
    return errorJson("QUEUE_FAILED", "Failed to queue note processing. Please try again.", 500);
  }

  return NextResponse.json({ note: withoutText(note) }, { status: 201 });
}
