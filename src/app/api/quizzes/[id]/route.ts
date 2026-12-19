import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { z } from "zod";
import { connectDB } from "@/lib/db";
import { Quiz } from "@/models/quiz.model";
import { noteIdParamSchema } from "@/lib/validators/note.schema";

type RouteContext = { params: Promise<{ id: string }> };

const attemptSchema = z
  .object({
    score: z.number().int().min(0),
    total: z.number().int().min(1),
  })
  .refine((body) => body.score <= body.total, { message: "score cannot exceed total" });

// Records a completed quiz attempt (expects a QUIZ id in {id}, not a note id).
export async function PATCH(request: Request, { params }: RouteContext) {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  const parsedId = noteIdParamSchema.safeParse(id);
  if (!parsedId.success) {
    return NextResponse.json({ message: "Invalid quiz id." }, { status: 400 });
  }

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ message: "Request body must be valid JSON." }, { status: 400 });
  }
  const parsedBody = attemptSchema.safeParse(raw);
  if (!parsedBody.success) {
    return NextResponse.json({ message: "Invalid attempt payload." }, { status: 400 });
  }

  await connectDB();

  const quiz = await Quiz.findById(parsedId.data);
  if (!quiz) {
    return NextResponse.json({ message: "Quiz not found." }, { status: 404 });
  }
  if (quiz.userId !== userId) {
    return NextResponse.json({ message: "Access denied." }, { status: 403 });
  }

  quiz.attempts.push({ score: parsedBody.data.score, total: parsedBody.data.total, takenAt: new Date() });
  await quiz.save();

  return NextResponse.json({ message: "Attempt recorded." });
}

// Expects a QUIZ id in {id} (not a note id).
export async function DELETE(_request: Request, { params }: RouteContext) {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  const parsed = noteIdParamSchema.safeParse(id);
  if (!parsed.success) {
    return NextResponse.json({ message: "Invalid quiz id." }, { status: 400 });
  }

  await connectDB();

  const quiz = await Quiz.findById(parsed.data);
  if (!quiz) {
    return NextResponse.json({ message: "Quiz not found." }, { status: 404 });
  }
  if (quiz.userId !== userId) {
    return NextResponse.json({ message: "Access denied." }, { status: 403 });
  }

  await quiz.deleteOne();
  return NextResponse.json({ message: "Quiz deleted." });
}
