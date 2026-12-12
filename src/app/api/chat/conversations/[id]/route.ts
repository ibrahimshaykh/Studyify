import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { connectDB } from "@/lib/db";
import { Conversation } from "@/models/conversation.model";
import { ChatMessage } from "@/models/chat-message.model";
import { conversationIdParamSchema } from "@/lib/validators/chat.schema";
import { loadHistory } from "@/lib/chat/persistence";

type RouteContext = { params: Promise<{ id: string }> };

const MESSAGES_LIMIT = 200;

// Ownership is part of every query: someone else's conversation is a 404, never a 403.
async function resolve(params: RouteContext["params"]) {
  const { userId } = await auth();
  if (!userId) return { error: NextResponse.json({ message: "Unauthorized" }, { status: 401 }) };

  const { id } = await params;
  const parsed = conversationIdParamSchema.safeParse(id);
  if (!parsed.success) {
    return { error: NextResponse.json({ message: "Invalid conversation id." }, { status: 400 }) };
  }

  await connectDB();
  const conversation = await Conversation.findOne({ _id: parsed.data, userId }).select("-messages").lean();
  if (!conversation) {
    return { error: NextResponse.json({ message: "Conversation not found." }, { status: 404 }) };
  }
  return { userId, id: parsed.data, conversation };
}

export async function GET(_request: Request, { params }: RouteContext) {
  const r = await resolve(params);
  if (r.error) return r.error;

  const messages = await loadHistory(r.id, r.userId, MESSAGES_LIMIT);
  return NextResponse.json({ conversation: r.conversation, messages });
}

export async function DELETE(_request: Request, { params }: RouteContext) {
  const r = await resolve(params);
  if (r.error) return r.error;

  await ChatMessage.deleteMany({ conversationId: r.id, userId: r.userId });
  await Conversation.deleteOne({ _id: r.id, userId: r.userId });
  return NextResponse.json({ message: "Conversation deleted." });
}
