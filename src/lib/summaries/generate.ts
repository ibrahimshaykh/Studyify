import { GENERATION_MODEL_ID } from "@/lib/ai/model-ids";
import { chatComplete } from "@/lib/ai-providers";
import type { TokenMeter } from "@/lib/usage/types";
import { splitSegments } from "./text";

const SINGLE_PASS_CHARS = 18000; // short docs are summarized in one shot
const SEG_SIZE = 14000; // per-part size when a doc is long
// Output caps (also what each call reserves from the daily allowance): a full summary vs one part's notes.
const SUMMARY_MAX_TOKENS = 3000;
const PART_MAX_TOKENS = 1300;

const SUMMARY_SYSTEM =
  "You are an expert study assistant that writes clear, thorough, exam-ready summaries of a " +
  "student's material. Your summary must be detailed enough that a student could revise from it " +
  "WITHOUT re-reading the original. Summarize ONLY what is in the provided text — never invent " +
  "facts, numbers, or definitions. Preserve the concrete details that matter for studying: " +
  "definitions, key numbers, formulas, names, dates, examples, and cause-and-effect relationships. " +
  "Write full, informative sentences — never vague one-word fragments or generic filler. Use clear Markdown.";

function finalPrompt(text: string): string {
  return (
    "Write a study summary of the following material for a student revising for an exam. Be specific " +
    "and substantive — every line should teach something concrete. Avoid vague, generic statements. " +
    "Respond in Markdown using exactly these section headings:\n\n" +
    "## Overview\n3-4 sentences explaining what the material covers and why it matters.\n\n" +
    "## Key Points\nA detailed bullet list of the most important ideas. Each bullet must be a complete, " +
    "informative sentence that actually explains the idea — include the specific facts, numbers, examples, " +
    "and reasoning from the text, not just keywords. Cover all the major topics; group related points together.\n\n" +
    "## Key Terms\nA bullet list of **term** — a clear, self-contained definition. Include every important " +
    "term, concept, or formula in the material (omit this section only if there genuinely are none).\n\n" +
    "Be comprehensive but do not repeat yourself. Material:\n---\n" + text
  );
}

function segmentPrompt(text: string, i: number, n: number): string {
  return (
    `This is part ${i} of ${n} of a longer document. Extract ALL the important information from THIS part ` +
    "as a detailed bullet list — key ideas, facts, definitions, numbers, formulas, names, and examples. " +
    "Keep the specifics; do not generalize or drop details. Use only what's in the text.\n\n" +
    "---\n" + text
  );
}

function combinePrompt(noteBlocks: string): string {
  return (
    "Below are detailed notes taken from consecutive parts of one document. Merge them into a single, " +
    "de-duplicated, exam-ready study summary in Markdown using exactly these headings:\n\n" +
    "## Overview\n3-4 sentences explaining what the material covers and why it matters.\n\n" +
    "## Key Points\nA detailed bullet list. Each bullet must be a complete, informative sentence that " +
    "explains the idea with its specific facts, numbers, and examples — not just keywords. Cover all major " +
    "topics and group related points together.\n\n" +
    "## Key Terms\nA bullet list of **term** — a clear definition (omit only if there genuinely are none).\n\n" +
    "Preserve the specific details from the notes; do not water them down. Notes:\n---\n" + noteBlocks
  );
}

// Summarize the whole document. Short docs → one pass. Long docs → map-reduce:
// summarize each part, then combine the parts into one clean summary.
// `meter`: the student's daily allowance; each call reserves its tokens first (see chatComplete).
export async function generateSummary(
  fullText: string,
  { meter }: { meter?: TokenMeter } = {}
): Promise<string> {
  if (fullText.length <= SINGLE_PASS_CHARS) {
    return chatComplete(GENERATION_MODEL_ID, [{ role: "user", content: finalPrompt(fullText) }], {
      system: SUMMARY_SYSTEM,
      maxTokens: SUMMARY_MAX_TOKENS,
      meter,
    });
  }

  const segments = splitSegments(fullText, SEG_SIZE);
  const partials: string[] = [];
  for (let i = 0; i < segments.length; i++) {
    try {
      const part = await chatComplete(
        GENERATION_MODEL_ID,
        [{ role: "user", content: segmentPrompt(segments[i], i + 1, segments.length) }],
        { system: SUMMARY_SYSTEM, maxTokens: PART_MAX_TOKENS, meter }
      );
      partials.push(`### Part ${i + 1}\n${part}`);
    } catch (err) {
      if (partials.length) break; // keep what we have if a later part fails (e.g. rate limit)
      throw err;
    }
  }

  return chatComplete(GENERATION_MODEL_ID, [{ role: "user", content: combinePrompt(partials.join("\n\n")) }], {
    system: SUMMARY_SYSTEM,
    maxTokens: SUMMARY_MAX_TOKENS,
    meter,
  });
}
