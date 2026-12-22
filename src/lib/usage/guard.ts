// The daily allowance for AI work outside chat (quizzes, summaries, insights).
import { NextResponse } from "next/server";
import type { ModelId } from "@/lib/ai/model-ids";
import { allowanceReachedResponse } from "@/lib/rate-limited";
import { allowanceErrorOf, isExhausted, type TokenMeter } from "./types";
import { getUsage, studentTimeZone, usageMeter } from "./usage";

export type GenerationBudget = { blocked: NextResponse; meter?: undefined } | { blocked: null; meter: TokenMeter };

/** 503 when usage/allowance data can't be read right now (fail closed; Redis is unreachable or similar). */
export function usageUnavailableResponse(message = "Your daily AI allowance couldn't be checked. Try again shortly."): NextResponse {
  return NextResponse.json({ error: { code: "USAGE_UNAVAILABLE", message } }, { status: 503 });
}

/**
 * Before any provider call: `blocked` is a 429 ALLOWANCE_REACHED when the student has used today's
 * allowance for `modelId` (no alternative model: these features always use the generation model), or a
 * 503 when the model's usage can't be read (fail closed). Otherwise `meter` reserves each call's tokens
 * (pass it to chatComplete), on the student's stored zone. Needs the database connected.
 */
export async function generationBudget(userId: string, modelId: ModelId): Promise<GenerationBudget> {
  const timeZone = await studentTimeZone(userId);
  const usage = (await getUsage(userId, timeZone)).find((u) => u.modelId === modelId);
  if (!usage) return { blocked: usageUnavailableResponse() };
  if (isExhausted(usage)) return { blocked: allowanceReachedResponse(usage, null) };
  return { blocked: null, meter: usageMeter(userId, modelId, timeZone) };
}

/** The 429 for a generation refused mid-way (a reservation over the allowance), else null. */
export function allowanceErrorResponse(err: unknown): NextResponse | null {
  const refused = allowanceErrorOf(err);
  return refused ? allowanceReachedResponse(refused.usage, null) : null;
}
