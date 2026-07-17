import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { connectDB } from "@/lib/db";
import {
  getNoteStats,
  getConversationStats,
  getSummaryStats,
  getQuizStats,
  getChunkStats,
  getQuizPerformance,
} from "@/lib/analytics/aggregate";
import { lastNDays, computeStreak } from "@/lib/analytics/streak";

const DAYS = 14;

export async function GET() {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
  }

  await connectDB();

  const [notes, conversations, summaries, quizzes, chunks, quizPerformance] = await Promise.all([
    getNoteStats(userId),
    getConversationStats(userId),
    getSummaryStats(userId),
    getQuizStats(userId),
    getChunkStats(userId),
    getQuizPerformance(userId),
  ]);

  const keys = lastNDays(DAYS);
  const bucketFor = (daily: { _id: string; count: number }[]) => {
    const map = new Map(daily.map((d) => [d._id, d.count]));
    return (k: string) => map.get(k) ?? 0;
  };
  const notesFor = bucketFor(notes.daily);
  const conversationsFor = bucketFor(conversations.daily);
  const summariesFor = bucketFor(summaries.daily);
  const quizzesFor = bucketFor(quizzes.daily);

  const activity = keys.map((date) => ({
    date,
    notes: notesFor(date),
    conversations: conversationsFor(date),
    summaries: summariesFor(date),
    quizzes: quizzesFor(date),
  }));

  const allActiveDays = [
    ...notes.activeDays,
    ...conversations.activeDays,
    ...summaries.activeDays,
    ...quizzes.activeDays,
  ];
  const streak = computeStreak(allActiveDays);

  return NextResponse.json({
    totals: {
      notes: notes.count,
      conversations: conversations.count,
      messages: conversations.messages,
      summaries: summaries.count,
      quizzes: quizzes.count,
      questions: quizzes.totalMcq + quizzes.totalSaq,
      chunks: chunks.count,
      storageBytes: notes.storageBytes,
    },
    activity,
    quiz: {
      quizzes: quizzes.count,
      totalMcq: quizzes.totalMcq,
      totalSaq: quizzes.totalSaq,
      avgPerQuiz: quizzes.count ? Math.round((quizzes.totalMcq + quizzes.totalSaq) / quizzes.count) : 0,
    },
    featureUsage: [
      { key: "notes", label: "Notes", value: notes.count },
      { key: "chat", label: "AI chats", value: conversations.count },
      { key: "summaries", label: "Summaries", value: summaries.count },
      { key: "quizzes", label: "Quizzes", value: quizzes.count },
    ],
    knowledge: { chunks: chunks.count, indexedNotes: chunks.indexedNotes },
    streak,
    quizPerformance,
  });
}
