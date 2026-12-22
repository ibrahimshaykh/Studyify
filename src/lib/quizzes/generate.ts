import { chatComplete } from "@/lib/ai-providers";
import type { TokenMeter } from "@/lib/usage/types";
import { parseJsonArray } from "./json-parse";
import { normalize, sanitizeMcq, sanitizeSaq, type Mcq, type Saq } from "./sanitize";
import { QUIZ_SYSTEM, mcqPrompt, saqPrompt } from "./prompts";

const BATCH = 10;

export async function generateQuestions({
  kind,
  text,
  target,
  existing = [],
  model,
  meter,
}: {
  kind: "mcq" | "saq";
  text: string;
  target: number;
  existing?: string[];
  model: string;
  /** The student's daily allowance: each call reserves its tokens first (see chatComplete). */
  meter?: TokenMeter;
}): Promise<(Mcq | Saq)[]> {
  const out: (Mcq | Saq)[] = [];
  const seen = new Set<string>();
  const avoidList: string[] = [];
  for (const q of existing) {
    seen.add(normalize(q));
    avoidList.push(q);
  }

  const maxAttempts = Math.ceil(target / BATCH) + 3;
  let attempts = 0;

  while (out.length < target && attempts < maxAttempts) {
    attempts++;
    const need = Math.min(BATCH, target - out.length);
    const avoid = avoidList.slice(-50);
    const prompt = kind === "mcq" ? mcqPrompt(text, need, avoid) : saqPrompt(text, need, avoid);

    let raw: string;
    try {
      raw = await chatComplete(model, [{ role: "user", content: prompt }], {
        system: QUIZ_SYSTEM,
        temperature: 0.6,
        maxTokens: kind === "mcq" ? 4096 : 2600,
        responseFormat: { type: "json_object" },
        meter,
      });
    } catch (err) {
      if (out.length) break; // partial success — keep what we have
      throw err; // nothing generated yet — surface the error
    }

    const items = parseJsonArray(raw);

    let added = 0;
    for (const item of items) {
      const q = kind === "mcq" ? sanitizeMcq(item) : sanitizeSaq(item);
      if (!q) continue;
      const norm = normalize(q.question);
      if (seen.has(norm)) continue;
      seen.add(norm);
      avoidList.push(q.question);
      out.push(q);
      added++;
      if (out.length >= target) break;
    }

    if (added === 0) break; // a whole batch produced nothing new — stop spinning
  }

  return out;
}
