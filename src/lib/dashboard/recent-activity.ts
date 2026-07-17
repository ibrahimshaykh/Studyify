import { Note } from "@/models/note.model";
import { Conversation } from "@/models/conversation.model";
import { Summary } from "@/models/summary.model";
import { Quiz } from "@/models/quiz.model";

type Kind = "note" | "chat" | "summary" | "quiz";

export type RecentActivity = { kind: Kind; title: string; href: string } | null;

const HREF_BY_KIND: Record<Kind, string> = {
  note: "/notes",
  chat: "/chat",
  summary: "/summaries",
  quiz: "/quizzes",
};

type Candidate = { kind: Kind; updatedAt: Date; title?: string; noteId?: string };

// The single most recently touched item across all four kinds of user
// activity -- what the dashboard's "Continue" card resumes. Summaries and
// quizzes don't carry their own display title (they reference a Note), so
// the winning candidate's title is looked up from its Note when needed.
export async function getMostRecentActivity(userId: string): Promise<RecentActivity> {
  const [note, conversation, summary, quiz] = await Promise.all([
    Note.findOne({ userId }, "title updatedAt", { sort: { updatedAt: -1 } }),
    Conversation.findOne({ userId }, "title updatedAt", { sort: { updatedAt: -1 } }),
    Summary.findOne({ userId }, "noteId updatedAt", { sort: { updatedAt: -1 } }),
    Quiz.findOne({ userId }, "noteId updatedAt", { sort: { updatedAt: -1 } }),
  ]);

  const candidates: Candidate[] = [];
  if (note) candidates.push({ kind: "note", updatedAt: note.updatedAt, title: note.title });
  if (conversation) candidates.push({ kind: "chat", updatedAt: conversation.updatedAt, title: conversation.title });
  if (summary) candidates.push({ kind: "summary", updatedAt: summary.updatedAt, noteId: String(summary.noteId) });
  if (quiz) candidates.push({ kind: "quiz", updatedAt: quiz.updatedAt, noteId: String(quiz.noteId) });

  if (candidates.length === 0) return null;

  candidates.sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
  const winner = candidates[0];

  let title = winner.title;
  if (!title && winner.noteId) {
    const relatedNote = await Note.findById(winner.noteId, "title");
    title = relatedNote?.title ?? "Untitled note";
  }

  return { kind: winner.kind, title: title ?? "Untitled", href: HREF_BY_KIND[winner.kind] };
}
