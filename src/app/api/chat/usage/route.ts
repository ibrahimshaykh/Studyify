// GET /api/chat/usage?timeZone=... - the signed-in student's daily token usage per chat model.
import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { z } from "zod";
import { connectDB } from "@/lib/db";
import { usageRatelimit } from "@/lib/rate-limit";
import { rateLimitedResponse } from "@/lib/rate-limited";
import { getUsage, studentTimeZone } from "@/lib/usage/usage";

const querySchema = z.object({ timeZone: z.string().max(64).optional() });

function errorJson(code: string, message: string, status: number) {
  return NextResponse.json({ error: { code, message } }, { status });
}

export async function GET(request: Request) {
  const { userId } = await auth();
  if (!userId) return errorJson("UNAUTHORIZED", "Unauthorized", 401);

  const { success, reset } = await usageRatelimit.limit(userId);
  if (!success) return rateLimitedResponse("Too many usage checks.", reset);

  // Only the time zone is read from the query; the user is always the Clerk session's.
  const timeZoneParam = new URL(request.url).searchParams.get("timeZone");
  const parsed = querySchema.safeParse(timeZoneParam === null ? {} : { timeZone: timeZoneParam });
  if (!parsed.success) return errorJson("INVALID_QUERY", "Invalid time zone.", 400);

  await connectDB(); // the allowance's active-student count may need computing
  // The requested zone only becomes the student's under the 7-day rule; the stored zone is used either way.
  const timeZone = await studentTimeZone(userId, parsed.data.timeZone);
  const models = await getUsage(userId, timeZone);
  return NextResponse.json({ models }, { headers: { "Cache-Control": "no-store" } });
}
