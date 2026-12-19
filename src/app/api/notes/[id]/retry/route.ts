import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { connectDB } from "@/lib/db";
import { Note } from "@/models/note.model";
import { noteIdParamSchema } from "@/lib/validators/note.schema";
import { inngest, NOTE_INGEST_REQUESTED } from "@/inngest/client";
import { isStaleQueued } from "@/lib/note-stale";

type RouteContext = { params: Promise<{ id: string }> };

function errorJson(code: string, message: string, status: number) {
  return NextResponse.json({ error: { code, message } }, { status });
}

// Re-queues ingestion for a failed note, or for a "ready" note that ended up
// with no chunks. The source (blob or URL) is still there; nothing to re-upload.
export async function POST(_request: Request, { params }: RouteContext) {
  const { userId } = await auth();
  if (!userId) return errorJson("UNAUTHORIZED", "Unauthorized", 401);

  const { id } = await params;
  const parsed = noteIdParamSchema.safeParse(id);
  if (!parsed.success) return errorJson("INVALID_ID", "Invalid note id.", 400);

  await connectDB();

  // Owner-scoped lookup: another user's note is indistinguishable from a missing one.
  const note = await Note.findOne({ _id: parsed.data, userId });
  if (!note) return errorJson("NOT_FOUND", "Note not found.", 404);

  const wasFailed = note.status === "failed";
  // A note stuck in "queued" (never picked up) can be re-queued too; a live run would have moved it on.
  const stuck = isStaleQueued(note);
  if (!wasFailed && !stuck && !(note.status === "ready" && note.chunkCount === 0)) {
    return errorJson("NOT_RETRYABLE", "This note can't be retried right now.", 409);
  }

  const previous = {
    status: note.status,
    errorCode: note.errorCode,
    errorMessage: note.errorMessage,
    resumeAt: note.resumeAt,
  };
  if (wasFailed) note.status = "processing";
  note.stage = "queued";
  note.errorCode = undefined;
  note.errorMessage = undefined;
  note.resumeAt = undefined;
  // A stuck note already reads processing/queued: mark it changed so the save refreshes updatedAt,
  // which hides Retry again for STALE_QUEUED_MS.
  if (stuck) note.markModified("stage");
  await note.save();

  try {
    await inngest.send({
      name: NOTE_INGEST_REQUESTED,
      data: { noteId: note._id.toString(), userId, reason: "retry" },
    });
  } catch {
    note.status = previous.status;
    note.errorCode = previous.errorCode;
    note.errorMessage = previous.errorMessage;
    note.resumeAt = previous.resumeAt;
    await note.save();
    return errorJson("QUEUE_FAILED", "Still couldn't queue processing. Please try again in a moment.", 500);
  }

  return NextResponse.json({ note });
}
