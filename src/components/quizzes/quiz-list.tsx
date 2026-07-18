"use client";

import { useState } from "react";
import { BrainCircuit } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

type Quiz = { _id: string; noteId: string; noteName?: string; mcqs: unknown[]; saqs: unknown[] };

// Matches the API's per-request MORE_MAX.
const ADD_MIN = 1;
const ADD_MAX = 50;

function QuizRow({
  quiz,
  onTake,
  onDelete,
  onRegenerate,
  onAddMore,
  isRegenerating,
  addingMcq,
  addingSaq,
}: {
  quiz: Quiz;
  onTake: (quiz: Quiz) => void;
  onDelete: (id: string) => void;
  onRegenerate: (noteId: string) => void;
  onAddMore: (noteId: string, quizId: string, kind: "mcq" | "saq", count: number) => void;
  isRegenerating: boolean;
  addingMcq: boolean;
  addingSaq: boolean;
}) {
  // Each kind gets its own count so users can add, say, 20 questions but
  // only 5 short answers.
  const [mcqInput, setMcqInput] = useState("10");
  const [saqInput, setSaqInput] = useState("5");
  const mcqCount = Math.max(ADD_MIN, Math.min(ADD_MAX, parseInt(mcqInput, 10) || ADD_MIN));
  const saqCount = Math.max(ADD_MIN, Math.min(ADD_MAX, parseInt(saqInput, 10) || ADD_MIN));

  const countFieldClass =
    "h-8 w-16 rounded-lg border border-border bg-card/60 px-2 text-center text-xs text-foreground transition-colors duration-150 focus:border-accent-from/60 focus:outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none";

  return (
    <Card className="group relative flex flex-col gap-3 overflow-hidden p-4 transition-transform duration-200 hover:-translate-y-0.5">
      <span
        aria-hidden="true"
        className="absolute inset-x-0 top-0 h-0.5 bg-accent-gradient opacity-0 transition-opacity duration-200 group-hover:opacity-100"
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="font-medium">{quiz.noteName ?? "Untitled note"}</p>
          <p className="text-sm text-muted-foreground">
            {quiz.mcqs.length} MCQs · {quiz.saqs.length} short-answer
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            onClick={() => onTake(quiz)}
            className="bg-accent-gradient text-white hover:opacity-90"
          >
            Take quiz
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={isRegenerating}
            onClick={() => onRegenerate(quiz.noteId)}
          >
            {isRegenerating ? "Regenerating…" : "Regenerate"}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="text-muted-foreground hover:text-destructive"
            onClick={() => onDelete(quiz._id)}
          >
            Delete
          </Button>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-foreground">
        <div className="flex items-center gap-2">
          <label htmlFor={`add-mcq-${quiz._id}`} className="sr-only">
            Number of multiple-choice questions to add
          </label>
          <input
            id={`add-mcq-${quiz._id}`}
            type="number"
            min={ADD_MIN}
            max={ADD_MAX}
            value={mcqInput}
            onChange={(e) => setMcqInput(e.target.value)}
            onBlur={() => setMcqInput(String(mcqCount))}
            className={countFieldClass}
          />
          <Button
            size="sm"
            variant="outline"
            disabled={addingMcq}
            onClick={() => onAddMore(quiz.noteId, quiz._id, "mcq", mcqCount)}
          >
            {addingMcq ? "Adding…" : "+ questions"}
          </Button>
        </div>
        <div className="flex items-center gap-2">
          <label htmlFor={`add-saq-${quiz._id}`} className="sr-only">
            Number of short-answer questions to add
          </label>
          <input
            id={`add-saq-${quiz._id}`}
            type="number"
            min={ADD_MIN}
            max={ADD_MAX}
            value={saqInput}
            onChange={(e) => setSaqInput(e.target.value)}
            onBlur={() => setSaqInput(String(saqCount))}
            className={countFieldClass}
          />
          <Button
            size="sm"
            variant="outline"
            disabled={addingSaq}
            onClick={() => onAddMore(quiz.noteId, quiz._id, "saq", saqCount)}
          >
            {addingSaq ? "Adding…" : "+ short answers"}
          </Button>
        </div>
      </div>
    </Card>
  );
}

export function QuizList({
  quizzes,
  onTake,
  onDelete,
  onRegenerate,
  onAddMore,
  regeneratingNoteId,
  addingMore,
}: {
  quizzes: Quiz[];
  onTake: (quiz: Quiz) => void;
  onDelete: (id: string) => void;
  onRegenerate: (noteId: string) => void;
  onAddMore: (noteId: string, quizId: string, kind: "mcq" | "saq", count: number) => void;
  regeneratingNoteId?: string | null;
  addingMore?: { quizId: string; kind: "mcq" | "saq" } | null;
}) {
  if (quizzes.length === 0) {
    return (
      <Card className="relative flex flex-col items-center gap-2 overflow-hidden p-10 text-center">
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_0%,var(--color-accent-glow),transparent_60%)] opacity-30"
        />
        <BrainCircuit aria-hidden="true" className="relative h-8 w-8 text-muted-foreground" />
        <p className="relative font-semibold">No quizzes yet</p>
        <p className="relative max-w-sm text-sm text-muted-foreground">
          Pick a note above and Studify will turn it into multiple-choice and short-answer questions.
        </p>
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      {quizzes.map((quiz) => (
        <QuizRow
          key={quiz._id}
          quiz={quiz}
          onTake={onTake}
          onDelete={onDelete}
          onRegenerate={onRegenerate}
          onAddMore={onAddMore}
          isRegenerating={regeneratingNoteId === quiz.noteId}
          addingMcq={addingMore?.quizId === quiz._id && addingMore.kind === "mcq"}
          addingSaq={addingMore?.quizId === quiz._id && addingMore.kind === "saq"}
        />
      ))}
    </div>
  );
}
