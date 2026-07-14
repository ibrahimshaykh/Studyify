import { serve } from "inngest/next";
import { inngest } from "@/inngest/client";
import { extractNoteTextFn } from "@/inngest/functions/extract-note-text";

export const { GET, POST, PUT } = serve({
  client: inngest,
  functions: [extractNoteTextFn],
});
