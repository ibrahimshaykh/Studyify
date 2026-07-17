import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { connectDB } from "@/lib/db";
import { getMostRecentActivity } from "@/lib/dashboard/recent-activity";
import {
  getNoteStats,
  getConversationStats,
  getSummaryStats,
  getQuizStats,
} from "@/lib/analytics/aggregate";
import { computeStreak } from "@/lib/analytics/streak";

export async function GET() {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
  }

  await connectDB();

  const [mostRecent, notes, conversations, summaries, quizzes] = await Promise.all([
    getMostRecentActivity(userId),
    getNoteStats(userId),
    getConversationStats(userId),
    getSummaryStats(userId),
    getQuizStats(userId),
  ]);

  const allActiveDays = [
    ...notes.activeDays,
    ...conversations.activeDays,
    ...summaries.activeDays,
    ...quizzes.activeDays,
  ];
  const { current, longest } = computeStreak(allActiveDays);

  return NextResponse.json({ mostRecent, streak: { current, longest } });
}
