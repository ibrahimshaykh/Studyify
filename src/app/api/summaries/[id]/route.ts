import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { connectDB } from "@/lib/db";
import { Note } from "@/models/note.model";
import { Summary } from "@/models/summary.model";
import { noteIdParamSchema } from "@/lib/validators/note.schema";
import { summariesRatelimit } from "@/lib/rate-limit";
import { cleanText } from "@/lib/summaries/text";
import { generateSummary } from "@/lib/summaries/generate";

const MAX_TOTAL = 14000 * 6; // SEG_SIZE * MAX_SEGMENTS, matches generate.ts

type RouteContext = { params: Promise<{ id: string }> };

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

  const { success } = await summariesRatelimit.limit(userId);
  if (!success) {
    return NextResponse.json(
      { message: "Too many summary requests. Please wait a few minutes and try again." },
      { status: 429 }
    );
  }

  await connectDB();

  const note = await Note.findById(parsed.data);
  if (!note) {
    return NextResponse.json({ message: "Note not found." }, { status: 404 });
  }
  if (note.userId !== userId) {
    return NextResponse.json({ message: "Access denied." }, { status: 403 });
  }
  if (note.status !== "ready") {
    return NextResponse.json(
      { message: "This note is still processing. Try again in a moment." },
      { status: 400 }
    );
  }

  const text = cleanText(note.extractedText ?? "");
  if (!text.trim()) {
    return NextResponse.json(
      { message: "No readable text found — this file may be scanned images rather than text." },
      { status: 422 }
    );
  }

  const truncated = text.length > MAX_TOTAL;
  const source = truncated ? text.slice(0, MAX_TOTAL) : text;

  let content: string;
  try {
    content = await generateSummary(source);
  } catch (err) {
    return NextResponse.json({ message: (err as Error).message || "The AI request failed." }, { status: 502 });
  }

  const summary = await Summary.findOneAndUpdate(
    { userId, noteId: note._id },
    { userId, noteId: note._id, content, aiModel: "llama-3.3-70b-versatile", truncated },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );

  return NextResponse.json({ summary });
}

export async function DELETE(_request: Request, { params }: RouteContext) {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  const parsed = noteIdParamSchema.safeParse(id);
  if (!parsed.success) {
    return NextResponse.json({ message: "Invalid summary id." }, { status: 400 });
  }

  await connectDB();

  const summary = await Summary.findById(parsed.data);
  if (!summary) {
    return NextResponse.json({ message: "Summary not found." }, { status: 404 });
  }
  if (summary.userId !== userId) {
    return NextResponse.json({ message: "Access denied." }, { status: 403 });
  }

  await summary.deleteOne();
  return NextResponse.json({ message: "Summary deleted." });
}
