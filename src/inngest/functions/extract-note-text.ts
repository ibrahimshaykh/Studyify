import { inngest, NOTE_UPLOADED_EVENT, NOTE_TEXT_EXTRACTED_EVENT } from "@/inngest/client";
import { connectDB } from "@/lib/db";
import { Note } from "@/models/note.model";
import { extractNoteText } from "@/lib/text-extraction";

export async function runExtraction({ noteId }: { noteId: string }) {
  await connectDB();
  const note = await Note.findById(noteId);
  if (!note) return null;

  try {
    const res = await fetch(note.storageKey);
    if (!res.ok) {
      throw new Error(`Failed to fetch note file: ${res.status} ${res.statusText}`);
    }
    const buffer = Buffer.from(await res.arrayBuffer());
    const text = await extractNoteText(note.fileType, buffer);
    note.extractedText = text;
    note.status = "ready";
    await note.save();
    try {
      await inngest.send({ name: NOTE_TEXT_EXTRACTED_EVENT, data: { noteId: note._id.toString() } });
    } catch (err) {
      console.error("failed to send note/text-extracted event:", err);
    }
    return note;
  } catch (err) {
    note.status = "failed";
    await note.save();
    throw err; // rethrow so Inngest's retry policy kicks in
  }
}

export const extractNoteTextFn = inngest.createFunction(
  { id: "extract-note-text", retries: 3, triggers: { event: NOTE_UPLOADED_EVENT } },
  async ({ event }) => {
    await runExtraction({ noteId: event.data.noteId });
  }
);
