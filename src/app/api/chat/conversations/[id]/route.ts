import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { connectDB } from "@/lib/db";
import { Conversation } from "@/models/conversation.model";
import { conversationIdParamSchema } from "@/lib/validators/chat.schema";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: RouteContext) {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  const parsed = conversationIdParamSchema.safeParse(id);
  if (!parsed.success) {
    return NextResponse.json({ message: "Invalid conversation id." }, { status: 400 });
  }

  await connectDB();

  const conversation = await Conversation.findById(parsed.data);
  if (!conversation) {
    return NextResponse.json({ message: "Conversation not found." }, { status: 404 });
  }
  if (conversation.userId !== userId) {
    return NextResponse.json({ message: "Access denied." }, { status: 403 });
  }

  return NextResponse.json({ conversation });
}

export async function DELETE(_request: Request, { params }: RouteContext) {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  const parsed = conversationIdParamSchema.safeParse(id);
  if (!parsed.success) {
    return NextResponse.json({ message: "Invalid conversation id." }, { status: 400 });
  }

  await connectDB();

  const conversation = await Conversation.findById(parsed.data);
  if (!conversation) {
    return NextResponse.json({ message: "Conversation not found." }, { status: 404 });
  }
  if (conversation.userId !== userId) {
    return NextResponse.json({ message: "Access denied." }, { status: 403 });
  }

  await conversation.deleteOne();
  return NextResponse.json({ message: "Conversation deleted." });
}
