// Allowance check for AI work outside chat (quizzes, summaries, insights): run it before any provider call.
import type { NextResponse } from "next/server";
import type { ModelId } from "@/lib/ai/model-ids";
import { allowanceReachedResponse, type AllowanceReachedBody } from "@/lib/rate-limited";
import { isExhausted } from "./types";
import { getUsage, studentTimeZone } from "./usage";

/**
 * The 429 ALLOWANCE_REACHED response when the student has used today's allowance for `modelId`, else
 * null. No alternative model is offered: these features always use the generation model.
 * Needs the database connected (the allowance may be computed on the first request of the day).
 */
export async function allowanceBlock(userId: string, modelId: ModelId): Promise<NextResponse<AllowanceReachedBody> | null> {
  const usage = await getUsage(userId, await studentTimeZone(userId));
  const mine = usage.find((u) => u.modelId === modelId);
  return mine && isExhausted(mine) ? allowanceReachedResponse(mine, null) : null;
}
