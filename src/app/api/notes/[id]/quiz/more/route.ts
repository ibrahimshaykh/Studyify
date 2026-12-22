import { GENERATION_MODEL_ID } from "@/lib/ai/model-ids";
import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { connectDB } from "@/lib/db";
import { Note } from "@/models/note.model";
import { Quiz } from "@/models/quiz.model";
import { noteIdParamSchema } from "@/lib/validators/note.schema";
import { quizzesRatelimit } from "@/lib/rate-limit";
import { generateQuestions } from "@/lib/quizzes/generate";
import { allowanceErrorResponse, generationBudget } from "@/lib/usage/guard";
import type { Mcq, Saq } from "@/lib/quizzes/sanitize";

const QUIZ_MODEL = GENERATION_MODEL_ID;
const MAX_CHARS = 12000;
const MORE_MAX = 50;
const TOTAL_MCQ_CAP = 300;
const TOTAL_SAQ_CAP = 200;

function toInt(v: unknown, dflt: number): number {
  const n = parseInt(String(v), 10);
  return Number.isFinite(n) ? n : dflt;
}
function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

type RouteContext = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: RouteContext) {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  const parsed = noteIdParamSchema.safeParse(id);
  if (!parsed.success) {
    return NextResponse.json({ message: "Invalid note id." }, { status: 400 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ message: "Request body must be valid JSON." }, { status: 400 });
  }
  const { kind, count } = (body ?? {}) as { kind?: string; count?: number };
  if (kind !== "mcq" && kind !== "saq") {
    return NextResponse.json({ message: "Invalid question type." }, { status: 400 });
  }

  const { success } = await quizzesRatelimit.limit(userId);
  if (!success) {
    return NextResponse.json(
      { message: "Too many quiz requests. Please wait a few minutes and try again." },
      { status: 429 }
    );
  }

  await connectDB();

  // The student's daily allowance for the generation model: checked before any provider call, and each
  // call reserves its tokens through the meter (parallel requests can't overrun it).
  const budget = await generationBudget(userId, QUIZ_MODEL);
  if (budget.blocked) return budget.blocked;

  const note = await Note.findById(parsed.data);
  if (!note) {
    return NextResponse.json({ message: "Note not found." }, { status: 404 });
  }
  if (note.userId !== userId) {
    return NextResponse.json({ message: "Access denied." }, { status: 403 });
  }

  const quiz = await Quiz.findOne({ userId, noteId: note._id });
  if (!quiz) {
    return NextResponse.json({ message: "Generate a quiz first." }, { status: 404 });
  }

  const current = kind === "mcq" ? quiz.mcqs.length : quiz.saqs.length;
  const cap = kind === "mcq" ? TOTAL_MCQ_CAP : TOTAL_SAQ_CAP;
  if (current >= cap) {
    return NextResponse.json(
      { message: `This quiz already has the maximum number of ${kind === "mcq" ? "MCQs" : "short-answer questions"}.` },
      { status: 400 }
    );
  }
  const room = cap - current;
  const n = clamp(toInt(count, kind === "mcq" ? 10 : 5), 1, MORE_MAX);
  const target = Math.min(n, room);

  const text = (note.extractedText ?? "").trim();
  if (!text) {
    return NextResponse.json(
      { message: "No readable text found — this file may be scanned images rather than text." },
      { status: 422 }
    );
  }
  const truncated = text.length > MAX_CHARS;
  const source = truncated ? text.slice(0, MAX_CHARS) : text;

  const existing = (kind === "mcq" ? quiz.mcqs : quiz.saqs).map((q) => q.question);

  let more: Awaited<ReturnType<typeof generateQuestions>>;
  try {
    more = await generateQuestions({ kind, text: source, target, existing, model: QUIZ_MODEL, meter: budget.meter });
  } catch (err) {
    const refused = allowanceErrorResponse(err);
    if (refused) return refused;
    return NextResponse.json({ message: (err as Error).message || "The AI request failed." }, { status: 502 });
  }

  if (more.length === 0) {
    return NextResponse.json({ message: "Couldn't generate more unique questions from this material." }, { status: 502 });
  }

  if (kind === "mcq") quiz.mcqs.push(...(more as Mcq[]));
  else quiz.saqs.push(...(more as Saq[]));
  quiz.truncated = quiz.truncated || truncated;
  await quiz.save();

  return NextResponse.json({ quiz, added: more.length });
}
