import { auth } from "@clerk/nextjs/server";
import { connectDB } from "@/lib/db";
import { Conversation } from "@/models/conversation.model";
import { chatRatelimit } from "@/lib/rate-limit";
import { retrieve, sourcesFromHits, listNoteTitles, getFullNotesContext, type FullNoteContext } from "@/lib/rag/retrieve";
import { chatStream, type ChatMessage } from "@/lib/ai-providers";
import { conversationIdParamSchema } from "@/lib/validators/chat.schema";

const PERSONA =
  "You are Studify's AI study assistant. You help students understand concepts and " +
  "study more effectively. Be clear, accurate, and encouraging. Use simple language " +
  "and concrete examples. Format answers with Markdown — short paragraphs, **bold** for " +
  "key terms, bullet or numbered lists, and fenced code blocks for code.";

// A plain title index, independent of what was asked -- included in every
// grounded system prompt so the model always knows the shape of the user's
// whole corpus, not just the passages that happened to match this one
// message. Without it, "which of my notes covers X?" or "what have I
// uploaded?" has nothing to answer from even when excerpts are attached for
// a different, narrower part of the same message.
function titleIndex(noteTitles: { noteId: string; title: string }[]): string {
  return noteTitles.map((t) => `- ${t.title}`).join("\n");
}

function buildRagSystem(
  hits: { text: string; noteId: string }[],
  sources: { noteId: string; noteName: string }[],
  noteTitles: { noteId: string; title: string }[]
) {
  const nameById = new Map(sources.map((s) => [s.noteId, s.noteName]));
  const context = hits
    .map((h, i) => `[${i + 1}] (from "${nameById.get(h.noteId) ?? "a note"}")\n${h.text}`)
    .join("\n\n");
  return (
    `${PERSONA}\n\n` +
    "The student has uploaded these notes:\n" +
    titleIndex(noteTitles) +
    "\n\nRelevant excerpts for this specific question are below. " +
    "Answer using this context first and cite the sources inline like [1], [2] where you use them. " +
    "If the excerpts don't fully cover the question, say so briefly, then answer from general knowledge " +
    "or from what the note titles above suggest.\n\n" +
    "=== NOTE EXCERPTS ===\n" +
    context +
    "\n=== END EXCERPTS ==="
  );
}

// Preferred over similarity search whenever the whole corpus is small enough
// to fit (see getFullNotesContext): the model gets everything verbatim, so it
// can answer "read me page 1" or questions about a note named "1.pdf" just as
// well as ones that happen to match a chunk's wording.
function buildFullContextSystem(notes: FullNoteContext[]): string {
  const context = notes.map((n, i) => `[${i + 1}] (from "${n.title}")\n${n.text}`).join("\n\n");
  return (
    `${PERSONA}\n\n` +
    "The student has uploaded these notes. Their full contents -- not just a search-matched " +
    "excerpt -- are included below, so you have complete access to everything in them, including " +
    "specific pages, sections, or details. Answer using this content and cite sources inline like " +
    "[1], [2] where you use them.\n\n" +
    "=== FULL NOTE CONTENTS ===\n" +
    context +
    "\n=== END NOTE CONTENTS ==="
  );
}

// Used when no passage scored above the retrieval threshold for this
// specific message -- common for broad/meta questions ("what notes do I
// have?", "summarize everything") that don't resemble any single narrow
// chunk. Without this, the model previously fell back to a bare generic
// persona with zero awareness that any notes existed at all.
function buildNoMatchSystem(noteTitles: { noteId: string; title: string }[]) {
  return (
    `${PERSONA}\n\n` +
    "The student has uploaded these notes:\n" +
    titleIndex(noteTitles) +
    "\n\nNo passage closely matching this specific question was found in them. Briefly say so, " +
    "then answer helpfully from general knowledge. If the question is ambiguous and could relate to " +
    "one of the notes above, you may ask which one they mean."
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

  if (conversationId) {
    const parsed = conversationIdParamSchema.safeParse(conversationId);
    if (!parsed.success) {
      return new Response(JSON.stringify({ message: "Invalid conversation id." }), { status: 400 });
    }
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
    conversation = new Conversation({ userId, title: titleFromMessage(content), lastModel: model });
  }

  conversation.messages.push({ role: "user", content: content.trim() });
  conversation.lastModel = model;
  const history: ChatMessage[] = conversation.messages.map((m) => ({ role: m.role, content: m.content }));

  let systemPrompt: string | undefined;
  let sources: { noteId: string; noteName: string }[] = [];
  try {
    const fullNotes = await getFullNotesContext(userId);
    if (fullNotes) {
      sources = fullNotes.map((n) => ({ noteId: n.noteId, noteName: n.title }));
      systemPrompt = buildFullContextSystem(fullNotes);
    } else {
      const [hits, noteTitles] = await Promise.all([
        retrieve(userId, content.trim(), 5),
        listNoteTitles(userId),
      ]);
      if (hits.length) {
        sources = await sourcesFromHits(hits);
        systemPrompt = buildRagSystem(hits, sources, noteTitles);
      } else if (noteTitles.length) {
        // Notes exist, just none matched this specific question -- still tell
        // the model they exist rather than leaving it fully blind.
        systemPrompt = buildNoMatchSystem(noteTitles);
      }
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

      send({
        type: "start",
        conversationId: conversation._id,
        title: conversation.title,
        sources,
      });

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

      if (!full) {
        send({ type: "error", message: "The AI returned an empty response. Please try again." });
        controller.close();
        return;
      }

      try {
        conversation.messages.push({
          role: "assistant",
          content: full,
          sourceNoteIds: sources.map((s) => s.noteId),
        });
        await conversation.save();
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
