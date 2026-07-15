import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { connectDB } from "@/lib/db";
import { Summary } from "@/models/summary.model";

export async function GET() {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
  }

  await connectDB();
  const summaries = await Summary.find({ userId }).sort({ updatedAt: -1 });
  return NextResponse.json({ summaries });
}
