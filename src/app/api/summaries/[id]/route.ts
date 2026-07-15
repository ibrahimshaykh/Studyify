import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { connectDB } from "@/lib/db";
import { Summary } from "@/models/summary.model";
import { noteIdParamSchema } from "@/lib/validators/note.schema";

type RouteContext = { params: Promise<{ id: string }> };

// Expects a SUMMARY id in `{id}` (not a note id) — deletes that summary.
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
