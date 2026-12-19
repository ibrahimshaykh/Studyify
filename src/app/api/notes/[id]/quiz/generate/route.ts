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

const QUIZ_MODEL = GENERATION_MODEL_ID;
const MAX_CHARS = 12000;
// Generation time scales directly with question count (~10 per AI call), so
// the default is a fast, substantial starter quiz — the add controls grow it
// on demand. 50/20 made every generate/regenerate a ~60s operation.
const DEFAULT_MCQ = 25;
const DEFAULT_SAQ = 10;
const MAX_MCQ_GEN = 100;
const MAX_SAQ_GEN = 60;
// Short notes shouldn't get the full default question count -- a 3-paragraph
// note asked for 50 MCQs ends up repeating the same handful of facts in
// different phrasing. One question per this many source characters (with a
// small floor so tiny notes still get a usable quiz) keeps volume in line
// with how much material is actually there.
const MIN_MCQ = 3;
const MIN_SAQ = 2;
const CHARS_PER_MCQ = 150;
const CHARS_PER_SAQ = 300;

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
  const { types, mcqCount, saqCount } = (body ?? {}) as { types?: string[]; mcqCount?: number; saqCount?: number };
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

  const lengthCapMcq = Math.max(MIN_MCQ, Math.floor(source.length / CHARS_PER_MCQ));
  const lengthCapSaq = Math.max(MIN_SAQ, Math.floor(source.length / CHARS_PER_SAQ));

  const nMcq = wantMcq ? Math.min(clamp(toInt(mcqCount, DEFAULT_MCQ), 1, MAX_MCQ_GEN), lengthCapMcq) : 0;
  const nSaq = wantSaq ? Math.min(clamp(toInt(saqCount, DEFAULT_SAQ), 1, MAX_SAQ_GEN), lengthCapSaq) : 0;

  let mcqs: Awaited<ReturnType<typeof generateQuestions>> = [];
  let saqs: Awaited<ReturnType<typeof generateQuestions>> = [];
  try {
    // MCQ and SAQ generation are independent, so they run concurrently —
    // sequential runs added the full SAQ duration (~15-20s) on top of the
    // MCQ batches for every generate/regenerate.
    [mcqs, saqs] = await Promise.all([
      wantMcq
        ? generateQuestions({ kind: "mcq", text: source, target: nMcq, model: QUIZ_MODEL, meter: budget.meter })
        : Promise.resolve([]),
      wantSaq
        ? generateQuestions({ kind: "saq", text: source, target: nSaq, model: QUIZ_MODEL, meter: budget.meter })
        : Promise.resolve([]),
    ]);
  } catch (err) {
    const refused = allowanceErrorResponse(err);
    if (refused) return refused;
    return NextResponse.json({ message: (err as Error).message || "The AI request failed." }, { status: 502 });
  }

  if (mcqs.length === 0 && saqs.length === 0) {
    return NextResponse.json(
      { message: "The AI couldn't produce questions from this material. Try a different or longer file." },
      { status: 502 }
    );
  }

  // attempts is reset on regenerate: old scores were earned against a
  // different question set, and keeping them would silently blend unrelated
  // percentages in the Analytics quiz-performance card.
  const quiz = await Quiz.findOneAndUpdate(
    { userId, noteId: note._id },
    { userId, noteId: note._id, mcqs, saqs, aiModel: QUIZ_MODEL, truncated, attempts: [] },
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
