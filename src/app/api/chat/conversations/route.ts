import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { connectDB } from "@/lib/db";
import { Conversation } from "@/models/conversation.model";

export async function GET() {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
  }

  await connectDB();
  const conversations = await Conversation.find({ userId })
    .select("title lastModel updatedAt")
    .sort({ updatedAt: -1 });

  return NextResponse.json({ conversations });
}
