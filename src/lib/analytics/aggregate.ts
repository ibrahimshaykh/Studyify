// src/lib/analytics/aggregate.ts
import { Note } from "@/models/note.model";
import { Conversation } from "@/models/conversation.model";
import { ChatMessage } from "@/models/chat-message.model";
import { Summary } from "@/models/summary.model";
import { Quiz } from "@/models/quiz.model";
import { Chunk } from "@/models/chunk.model";
import { startOfWindow } from "./streak";

const ACTIVITY_WINDOW_DAYS = 14;

type DailyBucket = { _id: string; count: number }[];

function dayGroup(field: string) {
  return { $dateToString: { format: "%Y-%m-%d", date: `$${field}`, timezone: "UTC" } };
}

export async function getNoteStats(userId: string) {
  const [result] = await Note.aggregate([
    { $match: { userId } },
    {
      $facet: {
        totals: [{ $group: { _id: null, count: { $sum: 1 }, storageBytes: { $sum: "$sizeBytes" } } }],
        daily: [
          { $match: { createdAt: { $gte: startOfWindow(ACTIVITY_WINDOW_DAYS) } } },
          { $group: { _id: dayGroup("createdAt"), count: { $sum: 1 } } },
        ],
        activeDays: [{ $group: { _id: dayGroup("createdAt") } }],
      },
    },
  ]);

  return {
    count: result.totals[0]?.count ?? 0,
    storageBytes: result.totals[0]?.storageBytes ?? 0,
    daily: result.daily as DailyBucket,
    activeDays: (result.activeDays as { _id: string }[]).map((d) => d._id),
  };
}

export async function getConversationStats(userId: string) {
  // Messages live in ChatMessage now; Conversation.messages is a legacy array kept only for migration.
  const [[result], messages] = await Promise.all([
    Conversation.aggregate([
      { $match: { userId } },
      {
        $facet: {
          totals: [{ $group: { _id: null, count: { $sum: 1 } } }],
          daily: [
            { $match: { createdAt: { $gte: startOfWindow(ACTIVITY_WINDOW_DAYS) } } },
            { $group: { _id: dayGroup("createdAt"), count: { $sum: 1 } } },
          ],
          // Streak counts a conversation as "active" on any day it was updated, not just created.
          activeDays: [{ $group: { _id: dayGroup("updatedAt") } }],
        },
      },
    ]),
    ChatMessage.countDocuments({ userId }),
  ]);

  return {
    count: result.totals[0]?.count ?? 0,
    messages,
    daily: result.daily as DailyBucket,
    activeDays: (result.activeDays as { _id: string }[]).map((d) => d._id),
  };
}

export async function getSummaryStats(userId: string) {
  const [result] = await Summary.aggregate([
    { $match: { userId } },
    {
      $facet: {
        totals: [{ $group: { _id: null, count: { $sum: 1 } } }],
        daily: [
          { $match: { createdAt: { $gte: startOfWindow(ACTIVITY_WINDOW_DAYS) } } },
          { $group: { _id: dayGroup("createdAt"), count: { $sum: 1 } } },
        ],
        activeDays: [{ $group: { _id: dayGroup("createdAt") } }],
      },
    },
  ]);

  return {
    count: result.totals[0]?.count ?? 0,
    daily: result.daily as DailyBucket,
    activeDays: (result.activeDays as { _id: string }[]).map((d) => d._id),
  };
}

export async function getQuizStats(userId: string) {
  const [result] = await Quiz.aggregate([
    { $match: { userId } },
    {
      $facet: {
        totals: [
          {
            $project: {
              mcqCount: { $size: { $ifNull: ["$mcqs", []] } },
              saqCount: { $size: { $ifNull: ["$saqs", []] } },
            },
          },
          { $group: { _id: null, count: { $sum: 1 }, totalMcq: { $sum: "$mcqCount" }, totalSaq: { $sum: "$saqCount" } } },
        ],
        daily: [
          { $match: { createdAt: { $gte: startOfWindow(ACTIVITY_WINDOW_DAYS) } } },
          { $group: { _id: dayGroup("createdAt"), count: { $sum: 1 } } },
        ],
        activeDays: [{ $group: { _id: dayGroup("createdAt") } }],
      },
    },
  ]);

  return {
    count: result.totals[0]?.count ?? 0,
    totalMcq: result.totals[0]?.totalMcq ?? 0,
    totalSaq: result.totals[0]?.totalSaq ?? 0,
    daily: result.daily as DailyBucket,
    activeDays: (result.activeDays as { _id: string }[]).map((d) => d._id),
  };
}

export async function getQuizPerformance(userId: string) {
  const [result] = await Quiz.aggregate([
    { $match: { userId } },
    { $unwind: "$attempts" },
    {
      $project: {
        pct: {
          $cond: [
            { $gt: ["$attempts.total", 0] },
            { $multiply: [{ $divide: ["$attempts.score", "$attempts.total"] }, 100] },
            0,
          ],
        },
      },
    },
    {
      $group: {
        _id: null,
        attemptsCount: { $sum: 1 },
        averageScorePct: { $avg: "$pct" },
        bestScorePct: { $max: "$pct" },
      },
    },
  ]);

  return {
    attemptsCount: result?.attemptsCount ?? 0,
    averageScorePct: result ? Math.round(result.averageScorePct) : 0,
    bestScorePct: result ? Math.round(result.bestScorePct) : 0,
  };
}

export async function getChunkStats(userId: string) {
  const [count, indexedResult] = await Promise.all([
    Chunk.countDocuments({ userId }),
    Chunk.aggregate([
      { $match: { userId } },
      { $group: { _id: "$noteId" } },
      { $count: "indexedNotes" },
    ]),
  ]);

  return {
    count,
    indexedNotes: indexedResult[0]?.indexedNotes ?? 0,
  };
}
