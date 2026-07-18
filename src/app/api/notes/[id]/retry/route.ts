import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { connectDB } from "@/lib/db";
import { Note } from "@/models/note.model";
import { noteIdParamSchema } from "@/lib/validators/note.schema";
import { inngest, NOTE_UPLOADED_EVENT } from "@/inngest/client";

type RouteContext = { params: Promise<{ id: string }> };

// Re-queues processing for a note whose background pipeline failed. The
// uploaded file is still in blob storage, so there's nothing to re-upload —
// only the note/uploaded event to re-send (the same recovery previously done
// by hand against the Inngest dev server).
export async function POST(_request: Request, { params }: RouteContext) {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  const parsed = noteIdParamSchema.safeParse(id);
  if (!parsed.success) {
    return NextResponse.json({ message: "Invalid note id." }, { status: 400 });
  }

  await connectDB();

  const note = await Note.findById(parsed.data);
  if (!note) {
    return NextResponse.json({ message: "Note not found." }, { status: 404 });
  }
  if (note.userId !== userId) {
    return NextResponse.json({ message: "Access denied." }, { status: 403 });
  }
  if (note.status !== "failed") {
    return NextResponse.json({ message: "Only failed notes can be retried." }, { status: 400 });
  }

  note.status = "processing";
  await note.save();

  try {
    await inngest.send({ name: NOTE_UPLOADED_EVENT, data: { noteId: note._id.toString() } });
  } catch {
    note.status = "failed";
    await note.save();
    return NextResponse.json(
      { message: "Still couldn't queue processing. Please try again in a moment." },
      { status: 500 }
    );
  }

  return NextResponse.json({ note });
}
