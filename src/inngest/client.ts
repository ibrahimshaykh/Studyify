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

export const NOTE_UPLOADED_EVENT = "note/uploaded";
export const NOTE_TEXT_EXTRACTED_EVENT = "note/text-extracted";
