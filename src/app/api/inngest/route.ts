import { serve } from "inngest/next";
import { inngest } from "@/inngest/client";
import { ingestNoteFn } from "@/inngest/functions/ingest-note";

// Ingestion steps (download, extraction, an embedding batch) can each take a
// while; give every step invocation up to 5 minutes.
export const maxDuration = 300;

export const { GET, POST, PUT } = serve({
  client: inngest,
  functions: [ingestNoteFn],
});
