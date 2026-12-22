import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { notesRatelimit } from "@/lib/rate-limit";

/**
 * GET /api/notes/upload-quota: the student's remaining uploads and when the limit resets, read
 * without consuming anything. The upload client checks it before each file, because @vercel/blob
 * hides the token route's 429 body behind a generic error.
 */
export async function GET() {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ error: { code: "UNAUTHORIZED", message: "Unauthorized" } }, { status: 401 });
  }
  let remaining: number, reset: number;
  try {
    ({ remaining, reset } = await notesRatelimit.getRemaining(userId));
  } catch {
    return NextResponse.json(
      { error: { code: "SERVICE_UNAVAILABLE", message: "Can't check your upload limit right now. Try again in a moment." } },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
  const resetAt = Number.isFinite(reset) && reset > Date.now() ? new Date(reset).toISOString() : null;
  return NextResponse.json({ remaining, resetAt }, { headers: { "Cache-Control": "no-store" } });
}
