import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { connectDB } from "@/lib/db";
import { Note } from "@/models/note.model";
import { noteIdParamSchema } from "@/lib/validators/note.schema";
import { deleteNoteFile } from "@/lib/blob";
import { Summary } from "@/models/summary.model";
import { Quiz } from "@/models/quiz.model";
import { Chunk } from "@/models/chunk.model";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: RouteContext) {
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

  return NextResponse.json({ note });
}

export async function DELETE(_request: Request, { params }: RouteContext) {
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

  await deleteNoteFile(note.storageKey);
  await note.deleteOne();
  await Summary.deleteOne({ noteId: note._id });
  await Quiz.deleteOne({ noteId: note._id });
  await Chunk.deleteMany({ noteId: note._id });

  return NextResponse.json({ message: "Note deleted." });
}
