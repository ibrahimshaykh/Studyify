import { inngest, NOTE_TEXT_EXTRACTED_EVENT } from "@/inngest/client";
import { connectDB } from "@/lib/db";
import { Note } from "@/models/note.model";
import { Chunk } from "@/models/chunk.model";
import { chunkText } from "@/lib/rag/chunk";
import { embedBatch } from "@/lib/embeddings";

export async function runIndexing({ noteId }: { noteId: string }) {
  await connectDB();
  const note = await Note.findById(noteId);
  if (!note) return;

  await Chunk.deleteMany({ noteId: note._id });

  const pieces = chunkText(note.extractedText ?? "");
  if (!pieces.length) return;

  const vectors = await embedBatch(pieces);
  const docs = pieces.map((text, i) => ({
    userId: note.userId,
    noteId: note._id,
    chunkIndex: i,
    text,
    embedding: vectors[i],
  }));
  await Chunk.insertMany(docs);
}

export const indexNoteChunksFn = inngest.createFunction(
  { id: "index-note-chunks", retries: 3, triggers: { event: NOTE_TEXT_EXTRACTED_EVENT } },
  async ({ event }) => {
    await runIndexing({ noteId: event.data.noteId });
  }
);
