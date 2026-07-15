import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { connectDB } from "@/lib/db";
import { Note } from "@/models/note.model";
import { Quiz } from "@/models/quiz.model";
import { noteIdParamSchema } from "@/lib/validators/note.schema";
import { quizzesRatelimit } from "@/lib/rate-limit";
import { generateQuestions } from "@/lib/quizzes/generate";

const QUIZ_MODEL = "llama-3.3-70b-versatile";
const MAX_CHARS = 12000;
const DEFAULT_MCQ = 50;
const DEFAULT_SAQ = 20;
const MAX_MCQ_GEN = 100;
const MAX_SAQ_GEN = 60;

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

  const body = await request.json();
  const { types, mcqCount, saqCount } = body as { types?: string[]; mcqCount?: number; saqCount?: number };
  const wantMcq = Array.isArray(types) && types.includes("mcq");
  const wantSaq = Array.isArray(types) && types.includes("saq");
  if (!wantMcq && !wantSaq) {
    return NextResponse.json({ message: "Choose at least one question type (MCQ or short answer)." }, { status: 400 });
  }

  const { success } = await quizzesRatelimit.limit(userId);
  if (!success) {
    return NextResponse.json(
      { message: "Too many quiz requests. Please wait a few minutes and try again." },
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
    return NextResponse.json({ message: "This note is still processing. Try again in a moment." }, { status: 400 });
  }

  const text = (note.extractedText ?? "").trim();
  if (!text) {
    return NextResponse.json(
      { message: "No readable text found — this file may be scanned images rather than text." },
      { status: 422 }
    );
  }

  const truncated = text.length > MAX_CHARS;
  const source = truncated ? text.slice(0, MAX_CHARS) : text;

  const nMcq = wantMcq ? clamp(toInt(mcqCount, DEFAULT_MCQ), 1, MAX_MCQ_GEN) : 0;
  const nSaq = wantSaq ? clamp(toInt(saqCount, DEFAULT_SAQ), 1, MAX_SAQ_GEN) : 0;

  let mcqs: Awaited<ReturnType<typeof generateQuestions>> = [];
  let saqs: Awaited<ReturnType<typeof generateQuestions>> = [];
  try {
    if (wantMcq) mcqs = await generateQuestions({ kind: "mcq", text: source, target: nMcq, model: QUIZ_MODEL });
    if (wantSaq) saqs = await generateQuestions({ kind: "saq", text: source, target: nSaq, model: QUIZ_MODEL });
  } catch (err) {
    return NextResponse.json({ message: (err as Error).message || "The AI request failed." }, { status: 502 });
  }

  if (mcqs.length === 0 && saqs.length === 0) {
    return NextResponse.json(
      { message: "The AI couldn't produce questions from this material. Try a different or longer file." },
      { status: 502 }
    );
  }

  const quiz = await Quiz.findOneAndUpdate(
    { userId, noteId: note._id },
    { userId, noteId: note._id, mcqs, saqs, aiModel: QUIZ_MODEL, truncated },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );

  const short: string[] = [];
  if (wantMcq && mcqs.length < nMcq) short.push(`${mcqs.length} of ${nMcq} MCQs`);
  if (wantSaq && saqs.length < nSaq) short.push(`${saqs.length} of ${nSaq} short-answer questions`);
  const notice = short.length
    ? `Only ${short.join(" and ")} could be generated from this material. Use "Add more" or try a longer file.`
    : "";

  return NextResponse.json({ quiz, notice });
}
