import { GENERATION_MODEL_ID } from "@/lib/ai/model-ids";
import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { connectDB } from "@/lib/db";
import { chatComplete } from "@/lib/ai-providers";
import { insightsRatelimit } from "@/lib/rate-limit";
import { getNoteStats, getConversationStats, getSummaryStats, getQuizStats } from "@/lib/analytics/aggregate";
import { computeStreak } from "@/lib/analytics/streak";
import { allowanceErrorResponse, generationBudget } from "@/lib/usage/guard";

const INSIGHTS_MODEL = GENERATION_MODEL_ID;

const SYSTEM =
  "You are an encouraging study coach. Given a student's usage stats on the Studify app, " +
  "write a short, motivating analysis. Use Markdown: one upbeat opening sentence, then a " +
  "bullet list of 2-3 specific, actionable suggestions based on the numbers. Keep it under " +
  "120 words. Do not invent data beyond what's given.";

export async function GET() {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
  }

  const { success } = await insightsRatelimit.limit(userId);
  if (!success) {
    return NextResponse.json(
      { message: "Too many insight requests. Please wait a few minutes and try again." },
      { status: 429 }
    );
  }

  await connectDB();

  // The student's daily allowance for the generation model: checked before any provider call, and each
  // call reserves its tokens through the meter (parallel requests can't overrun it).
  const budget = await generationBudget(userId, INSIGHTS_MODEL);
  if (budget.blocked) return budget.blocked;

  const [notes, conversations, summaries, quizzes] = await Promise.all([
    getNoteStats(userId),
    getConversationStats(userId),
    getSummaryStats(userId),
    getQuizStats(userId),
  ]);

  if (notes.count + conversations.count + summaries.count + quizzes.count === 0) {
    return NextResponse.json({
      insights:
        "You're just getting started! Upload your first set of notes, then try the AI chat and a quiz to see your progress grow here.",
    });
  }

  const streak = computeStreak(quizzes.activeDays);
  const stats =
    `Notes uploaded: ${notes.count}\n` +
    `AI conversations: ${conversations.count}\n` +
    `Summaries generated: ${summaries.count}\n` +
    `Quizzes created: ${quizzes.count} (with ${quizzes.totalMcq + quizzes.totalSaq} questions total)\n` +
    `Longest quiz streak: ${streak.longest} day(s)`;

  let insights: string;
  try {
    insights = await chatComplete(
      INSIGHTS_MODEL,
      [{ role: "user", content: `Here are my Studify stats:\n${stats}\n\nGive me my study insights.` }],
      { system: SYSTEM, temperature: 0.7, maxTokens: 350, meter: budget.meter }
    );
  } catch (err) {
    const refused = allowanceErrorResponse(err);
    if (refused) return refused;
    return NextResponse.json({ message: (err as Error).message || "Could not generate insights." }, { status: 502 });
  }

  return NextResponse.json({ insights });
}
