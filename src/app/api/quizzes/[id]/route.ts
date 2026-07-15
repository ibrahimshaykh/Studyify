import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { connectDB } from "@/lib/db";
import { Quiz } from "@/models/quiz.model";
import { noteIdParamSchema } from "@/lib/validators/note.schema";

type RouteContext = { params: Promise<{ id: string }> };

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
