import { Inngest } from "inngest";

// isDev forces events to the local Inngest Dev Server (`npm run dev:inngest`)
// during development. Without it, the INNGEST_EVENT_KEY in .env.local makes
// the SDK send events to Inngest Cloud, where no local function ever runs --
// notes then sit on "Processing…" forever. Production (NODE_ENV=production)
// still uses the cloud keys.
export const inngest = new Inngest({
  id: "studify",
  isDev: process.env.NODE_ENV === "development",
});

export const NOTE_INGEST_REQUESTED = "note/ingest.requested";
export type NoteIngestRequestedData = {
  noteId: string;
  userId: string;
  reason: "created" | "retry" | "reindex";
};

export const NOTE_DELETED = "note/deleted";
export type NoteDeletedData = { noteId: string; userId: string };

/** @deprecated removed in Task 18 */
export const NOTE_UPLOADED_EVENT = "note/uploaded";
