"use client";

import { useCallback, useEffect, useState } from "react";
import { BrainCircuit } from "lucide-react";
import { QuizList } from "@/components/quizzes/quiz-list";
import { QuizTaker } from "@/components/quizzes/quiz-taker";
import { BorderBeam } from "@/components/magicui/border-beam";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { GeneratingIndicator } from "@/components/ui/generating-indicator";
import { Skeleton } from "@/components/ui/skeleton";
import { readCache, writeCache } from "@/lib/client-cache";
import { LimitNotice, limitFromErrorBody, type LimitInfo } from "@/components/chat/limit-notice";

type Note = { _id: string; title: string; status: "processing" | "ready" | "failed" };
type Mcq = { question: string; options: string[]; correctIndex: number; explanation: string };
type Quiz = { _id: string; noteId: string; noteName?: string; mcqs: Mcq[]; saqs: { question: string; answer: string }[] };

export default function QuizzesPage() {
  // Seeded from the session cache so revisits paint instantly, refreshed in
  // the background by load().
  const [notes, setNotes] = useState<Note[]>(() => readCache<Note[]>("api:/api/notes") ?? []);
  const [quizzes, setQuizzesState] = useState<Quiz[]>(
    () => readCache<Quiz[]>("api:/api/quizzes") ?? []
  );
  const [activeQuiz, setActiveQuiz] = useState<Quiz | null>(null);
  const [generatingNoteId, setGeneratingNoteId] = useState<string | null>(null);
  const [addingMore, setAddingMore] = useState<{ quizId: string; kind: "mcq" | "saq" } | null>(null);
  const [removing, setRemoving] = useState<{ quizId: string; kind: "mcq" | "saq" } | null>(null);
  const [error, setError] = useState<string | null>(null);
  // A reached limit (the daily AI allowance) is shown as a notice instead of error text.
  const [limit, setLimit] = useState<LimitInfo | null>(null);
  // Skeletons show only on the true first visit (nothing cached yet).
  const [loaded, setLoaded] = useState(() => readCache<Quiz[]>("api:/api/quizzes") !== undefined);

  const setQuizzes = useCallback((next: Quiz[] | ((prev: Quiz[]) => Quiz[])) => {
    setQuizzesState((prev) =>
      writeCache("api:/api/quizzes", typeof next === "function" ? next(prev) : next)
    );
  }, []);

  const load = useCallback(async () => {
    const [notesRes, quizzesRes] = await Promise.all([fetch("/api/notes"), fetch("/api/quizzes")]);
    const notesBody = await notesRes.json();
    const quizzesBody = await quizzesRes.json();
    setNotes(writeCache("api:/api/notes", notesBody.notes ?? []));
    setQuizzes(quizzesBody.quizzes ?? []);
    setLoaded(true);
  }, [setQuizzes]);

  useEffect(() => {
    load();
  }, [load]);

  async function generateQuiz(noteId: string) {
    setError(null);
    setLimit(null);
    setGeneratingNoteId(noteId);
    try {
      const res = await fetch(`/api/notes/${noteId}/quiz/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ types: ["mcq", "saq"] }),
      });
      const body = await res.json();
      if (!res.ok) {
        const reached = limitFromErrorBody(body);
        if (reached) setLimit(reached);
        else setError(body.message ?? "Could not generate quiz.");
        return;
      }
      await load();
    } finally {
      setGeneratingNoteId(null);
    }
  }

  async function deleteQuiz(id: string) {
    await fetch(`/api/quizzes/${id}`, { method: "DELETE" });
    setQuizzes((prev) => prev.filter((q) => q._id !== id));
    if (activeQuiz?._id === id) setActiveQuiz(null);
  }

  async function addMore(noteId: string, quizId: string, kind: "mcq" | "saq", count: number) {
    setError(null);
    setLimit(null);
    setAddingMore({ quizId, kind });
    try {
      const res = await fetch(`/api/notes/${noteId}/quiz/more`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, count }),
      });
      const body = await res.json();
      if (!res.ok) {
        const reached = limitFromErrorBody(body);
        if (reached) setLimit(reached);
        else setError(body.message ?? "Could not add more questions.");
        return;
      }
      await load();
      if (activeQuiz?._id === quizId) {
        setActiveQuiz((prev) => (prev ? { ...prev, ...body.quiz } : prev));
      }
    } finally {
      setAddingMore(null);
    }
  }

  async function removeQuestions(quizId: string, kind: "mcq" | "saq", count: number) {
    setError(null);
    setRemoving({ quizId, kind });
    try {
      const res = await fetch(`/api/quizzes/${quizId}/remove`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, count }),
      });
      const body = await res.json();
      if (!res.ok) {
        setError(body.message ?? "Could not remove questions.");
        return;
      }
      setQuizzes((prev) =>
        prev.map((q) => (q._id === quizId ? { ...q, mcqs: body.quiz.mcqs, saqs: body.quiz.saqs } : q))
      );
      if (activeQuiz?._id === quizId) {
        setActiveQuiz((prev) => (prev ? { ...prev, mcqs: body.quiz.mcqs, saqs: body.quiz.saqs } : prev));
      }
    } finally {
      setRemoving(null);
    }
  }

  if (activeQuiz) {
    return (
      <QuizTaker
        quizId={activeQuiz._id}
        mcqs={activeQuiz.mcqs}
        saqs={activeQuiz.saqs}
        onExit={() => setActiveQuiz(null)}
      />
    );
  }

  const quizzedNoteIds = new Set(quizzes.map((q) => q.noteId));
  const readyNotes = notes.filter((n) => n.status === "ready" && !quizzedNoteIds.has(n._id));

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-semibold">Quizzes</h1>
      {error && <p className="text-sm text-destructive">{error}</p>}
      {limit && <LimitNotice limit={limit} />}

      <Card className="relative flex flex-col gap-3 overflow-hidden p-5">
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_15%_0%,var(--color-accent-glow),transparent_55%)] opacity-25"
        />
        <div className="relative flex items-center gap-2">
          <BrainCircuit aria-hidden="true" className="h-4 w-4 text-accent-from" />
          <h2 className="text-sm font-semibold">Generate a quiz</h2>
        </div>
        <div className="relative flex flex-wrap gap-2">
          {readyNotes.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {notes.length === 0
                ? "Upload a note first, then come back here to generate a quiz from it."
                : notes.every((n) => n.status !== "ready")
                  ? "Your notes are still processing — quizzes will be available once they're ready."
                  : "Every ready note already has a quiz — upload another note to keep going."}
            </p>
          ) : (
            readyNotes.map((note) => (
              <Button
                key={note._id}
                size="sm"
                disabled={generatingNoteId === note._id}
                onClick={() => generateQuiz(note._id)}
                className="rounded-full bg-accent-gradient text-white hover:opacity-90"
              >
                {generatingNoteId === note._id ? "Generating…" : note.title}
              </Button>
            ))
          )}
        </div>
        {generatingNoteId && (
          <GeneratingIndicator
            label={`Writing a quiz from ${notes.find((n) => n._id === generatingNoteId)?.title ?? "your note"}`}
            hint="The AI is reading your note and drafting multiple-choice and short-answer questions — this usually takes 10–20 seconds."
          />
        )}
        {/* Beam colors come from --color-accent-from/-to (theme tokens). */}
        <BorderBeam />
      </Card>

      {!loaded && quizzes.length === 0 ? (
        <div className="flex flex-col gap-2">
          <Skeleton className="h-[74px] w-full" />
          <Skeleton className="h-[74px] w-full" />
        </div>
      ) : (
        <QuizList
          quizzes={quizzes.map((q) => ({ ...q, noteName: q.noteName ?? notes.find((n) => n._id === q.noteId)?.title }))}
          onTake={(quiz) => setActiveQuiz(quizzes.find((q) => q._id === quiz._id) ?? null)}
          onDelete={deleteQuiz}
          onRegenerate={generateQuiz}
          onAddMore={addMore}
          onRemove={removeQuestions}
          regeneratingNoteId={generatingNoteId}
          addingMore={addingMore}
          removing={removing}
        />
      )}
    </div>
  );
}
