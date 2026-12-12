import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { connectDB } from "@/lib/db";
import { Note } from "@/models/note.model";
import { noteIdParamSchema } from "@/lib/validators/note.schema";
import { deleteNoteFile } from "@/lib/blob";
import { Summary } from "@/models/summary.model";
import { Quiz } from "@/models/quiz.model";
import { Chunk } from "@/models/chunk.model";
import { IngestArtifact } from "@/models/ingest-artifact.model";
import { inngest, NOTE_DELETED } from "@/inngest/client";

type RouteContext = { params: Promise<{ id: string }> };

function errorJson(code: string, message: string, status: number) {
  return NextResponse.json({ error: { code, message } }, { status });
}

export async function GET(_request: Request, { params }: RouteContext) {
  const { userId } = await auth();
  if (!userId) return errorJson("UNAUTHORIZED", "Unauthorized", 401);

  const { id } = await params;
  const parsed = noteIdParamSchema.safeParse(id);
  if (!parsed.success) return errorJson("INVALID_ID", "Invalid note id.", 400);

  await connectDB();

  // Owner-scoped: another user's note looks the same as a missing one.
  const note = await Note.findOne({ _id: parsed.data, userId });
  if (!note) return errorJson("NOT_FOUND", "Note not found.", 404);

  return NextResponse.json({ note });
}

export async function DELETE(_request: Request, { params }: RouteContext) {
  const { userId } = await auth();
  if (!userId) return errorJson("UNAUTHORIZED", "Unauthorized", 401);

  const { id } = await params;
  const parsed = noteIdParamSchema.safeParse(id);
  if (!parsed.success) return errorJson("INVALID_ID", "Invalid note id.", 400);

  await connectDB();

  const note = await Note.findOne({ _id: parsed.data, userId });
  if (!note) return errorJson("NOT_FOUND", "Note not found.", 404);

  const noteId = note._id;

  // Tell any in-flight ingestion to stop. Best effort.
  try {
    await inngest.send({ name: NOTE_DELETED, data: { noteId: noteId.toString(), userId } });
  } catch (err) {
    console.error("[notes] failed to send note/deleted:", err);
  }

  // The Note document goes FIRST: ingestion treats "note missing" as the stop
  // signal, so nothing it writes afterwards can resurrect orphaned data.
  await Note.deleteOne({ _id: noteId, userId });
  await Chunk.deleteMany({ noteId, userId });
  await Summary.deleteOne({ noteId, userId });
  await Quiz.deleteOne({ noteId, userId });
  await IngestArtifact.deleteMany({ noteId });
  // ChatMessage citations are intentionally left as-is.

  // Blob last and non-fatal; only file notes, and only if no other file note of this owner points at it (url notes store arbitrary hrefs and must not pin a blob).
  if (note.sourceType !== "url") {
    try {
      const shared = await Note.exists({ storageKey: note.storageKey, sourceType: "file", userId, _id: { $ne: noteId } });
      if (!shared) await deleteNoteFile(note.storageKey);
    } catch (err) {
      console.error("[notes] failed to delete blob:", err);
    }
  }

  return NextResponse.json({ message: "Note deleted." });
}
