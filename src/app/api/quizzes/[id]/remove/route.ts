import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { connectDB } from "@/lib/db";
import { Quiz } from "@/models/quiz.model";
import { noteIdParamSchema } from "@/lib/validators/note.schema";

const REMOVE_MAX = 50;

function toInt(v: unknown, dflt: number): number {
  const n = parseInt(String(v), 10);
  return Number.isFinite(n) ? n : dflt;
}

// Removes the last `count` questions of a kind from a quiz (expects a QUIZ
// id in {id}, not a note id). The newest questions go first, mirroring how
// "add more" appends. Attempts are kept: each stores its own score/total,
// so past percentages stay well-defined.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  const parsed = noteIdParamSchema.safeParse(id);
  if (!parsed.success) {
    return NextResponse.json({ message: "Invalid quiz id." }, { status: 400 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ message: "Request body must be valid JSON." }, { status: 400 });
  }
  const { kind } = (body ?? {}) as { kind?: string; count?: number };
  if (kind !== "mcq" && kind !== "saq") {
    return NextResponse.json({ message: "Invalid question type." }, { status: 400 });
  }
  const count = Math.max(1, Math.min(REMOVE_MAX, toInt(((body ?? {}) as { count?: number }).count, 1)));

  await connectDB();

  const quiz = await Quiz.findById(parsed.data);
  if (!quiz) {
    return NextResponse.json({ message: "Quiz not found." }, { status: 404 });
  }
  if (quiz.userId !== userId) {
    return NextResponse.json({ message: "Access denied." }, { status: 403 });
  }

  const list = kind === "mcq" ? quiz.mcqs : quiz.saqs;
  if (list.length === 0) {
    return NextResponse.json(
      { message: kind === "mcq" ? "No questions left to remove." : "No short answers left to remove." },
      { status: 400 }
    );
  }

  // Clamp to what's actually there; removing "more than exists" just empties it.
  list.splice(Math.max(0, list.length - count), count);
  await quiz.save();

  return NextResponse.json({ quiz });
}
