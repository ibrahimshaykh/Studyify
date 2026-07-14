import { auth } from "@clerk/nextjs/server";
import { connectDB } from "@/lib/db";
import { Conversation } from "@/models/conversation.model";
import { chatRatelimit } from "@/lib/rate-limit";
import { retrieve, sourcesFromHits } from "@/lib/rag/retrieve";
import { chatStream, type ChatMessage } from "@/lib/ai-providers";

const PERSONA =
  "You are Studify's AI study assistant. You help students understand concepts and " +
  "study more effectively. Be clear, accurate, and encouraging. Use simple language " +
  "and concrete examples. Format answers with Markdown — short paragraphs, **bold** for " +
  "key terms, bullet or numbered lists, and fenced code blocks for code.";

function buildRagSystem(hits: { text: string; noteId: string }[], sources: { noteId: string; noteName: string }[]) {
  const nameById = new Map(sources.map((s) => [s.noteId, s.noteName]));
  const context = hits
    .map((h, i) => `[${i + 1}] (from "${nameById.get(h.noteId) ?? "a note"}")\n${h.text}`)
    .join("\n\n");
  return (
    `${PERSONA}\n\n` +
    "The student has uploaded study notes. Relevant excerpts are below. " +
    "Answer using this context first and cite the sources inline like [1], [2] where you use them. " +
    "If the excerpts don't fully cover the question, say so briefly and then answer from general knowledge.\n\n" +
    "=== NOTE EXCERPTS ===\n" +
    context +
    "\n=== END EXCERPTS ==="
  );
}

function titleFromMessage(text: string): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= 40) return clean;
  return clean.slice(0, 40).replace(/\s\S*$/, "") + "…";
}

export async function POST(request: Request) {
  const { userId } = await auth();
  if (!userId) {
    return new Response(JSON.stringify({ message: "Unauthorized" }), { status: 401 });
  }

  const { success } = await chatRatelimit.limit(userId);
  if (!success) {
    return new Response(
      JSON.stringify({ message: "Too many messages. Please wait a few minutes and try again." }),
      { status: 429 }
    );
  }

  const body = await request.json();
  const { conversationId, model, content } = body as { conversationId?: string; model: string; content: string };

  if (!content || !content.trim()) {
    return new Response(JSON.stringify({ message: "Message cannot be empty." }), { status: 400 });
  }
  if (!model) {
    return new Response(JSON.stringify({ message: "Please choose a model." }), { status: 400 });
  }

  await connectDB();

  let conversation;
  if (conversationId) {
    conversation = await Conversation.findById(conversationId);
    if (!conversation) {
      return new Response(JSON.stringify({ message: "Conversation not found." }), { status: 404 });
    }
    if (conversation.userId !== userId) {
      return new Response(JSON.stringify({ message: "Access denied." }), { status: 403 });
    }
  } else {
    conversation = new Conversation({ userId, title: titleFromMessage(content), model });
  }

  conversation.messages.push({ role: "user", content: content.trim() });
  // The schema's `model` field collides with Mongoose's inherited `Document.prototype.model()`
  // method, so a plain `conversation.model = model` assignment fails to type-check (TS resolves
  // `.model` to the method signature, not the string field). `$set()` would be the idiomatic
  // Mongoose escape hatch, but it's a real Document method the test's plain fake object doesn't
  // implement — so we do a runtime-plain assignment through a narrow type cast instead, which
  // works identically against both the real Mongoose document and the test's FakeConversation.
  (conversation as unknown as { model: string }).model = model;
  const history: ChatMessage[] = conversation.messages.map((m) => ({ role: m.role, content: m.content }));

  let systemPrompt: string | undefined;
  let sources: { noteId: string; noteName: string }[] = [];
  try {
    const hits = await retrieve(userId, content.trim(), 5);
    if (hits.length) {
      sources = await sourcesFromHits(hits);
      systemPrompt = buildRagSystem(hits, sources);
    }
  } catch (err) {
    console.error("rag retrieve error:", err);
  }

  const encoder = new TextEncoder();
  const ac = new AbortController();
  request.signal.addEventListener("abort", () => ac.abort());

  const stream = new ReadableStream({
    async start(controller) {
      const send = (obj: unknown) => {
        try {
          controller.enqueue(encoder.encode(JSON.stringify(obj) + "\n"));
        } catch {
          // controller already closed
        }
      };

      send({ type: "start", conversationId: conversation._id, title: conversation.title, sources });

      let full = "";
      try {
        full = await chatStream(
          model,
          history,
          (delta) => send({ type: "delta", text: delta }),
          ac.signal,
          { system: systemPrompt }
        );
      } catch (err) {
        send({ type: "error", message: (err as Error).message || "The AI request failed." });
        controller.close();
        return;
      }

      try {
        if (full) {
          conversation.messages.push({
            role: "assistant",
            content: full,
            sourceNoteIds: sources.map((s) => s.noteId),
          });
          await conversation.save();
        }
        send({ type: "done", conversationId: conversation._id, title: conversation.title });
      } catch (err) {
        console.error("chat save error:", err);
        send({ type: "error", message: "Reply received, but it couldn't be saved." });
      }
      controller.close();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-cache",
      "X-Accel-Buffering": "no",
    },
  });
}
