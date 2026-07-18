"use client";

import { useState } from "react";
import { BrainCircuit, Minus, Plus } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

type Quiz = { _id: string; noteId: string; noteName?: string; mcqs: unknown[]; saqs: unknown[] };
type Kind = "mcq" | "saq";
type PendingOp = { quizId: string; kind: Kind } | null;

// Matches the API's per-request caps for both adding and removing.
const COUNT_MIN = 1;
const COUNT_MAX = 50;

const clampCount = (n: number) => Math.max(COUNT_MIN, Math.min(COUNT_MAX, n));

const ACTION_BUTTON_CLASS =
  "flex h-8 w-8 items-center justify-center rounded-lg border border-border bg-card/60 text-muted-foreground transition-colors duration-150 hover:border-accent-from/60 hover:text-foreground disabled:opacity-40 disabled:hover:border-border disabled:hover:text-muted-foreground";

const COUNT_FIELD_CLASS =
  "h-8 w-14 rounded-lg border border-border bg-card/60 px-2 text-center text-xs text-foreground transition-colors duration-150 focus:border-accent-from/60 focus:outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none";

/**
 * [−] [count] [+] group where the icons ARE the actions: “+” adds `count`
 * questions of this kind to the quiz, “−” removes that many from the total.
 */
function QuestionCountControl({
  quiz,
  kind,
  label,
  defaultCount,
  available,
  adding,
  removing,
  onAdd,
  onRemove,
}: {
  quiz: Quiz;
  kind: Kind;
  label: string;
  defaultCount: string;
  available: number;
  adding: boolean;
  removing: boolean;
  onAdd: (count: number) => void;
  onRemove: (count: number) => void;
}) {
  const [input, setInput] = useState(defaultCount);
  const count = clampCount(parseInt(input, 10) || COUNT_MIN);
  const busy = adding || removing;
  const fieldId = `count-${kind}-${quiz._id}`;

  return (
    <div className="flex items-center gap-1.5">
      <button
        type="button"
        aria-label={`Remove ${count} ${label}`}
        title={`Remove ${count} ${label}`}
        disabled={busy || available === 0}
        onClick={() => onRemove(count)}
        className={ACTION_BUTTON_CLASS}
      >
        <Minus aria-hidden="true" className="h-3.5 w-3.5" />
      </button>
      <label htmlFor={fieldId} className="sr-only">
        Number of {label} to add or remove
      </label>
      <input
        id={fieldId}
        type="number"
        min={COUNT_MIN}
        max={COUNT_MAX}
        value={input}
        disabled={busy}
        onChange={(e) => setInput(e.target.value)}
        onBlur={() => setInput(String(count))}
        className={COUNT_FIELD_CLASS}
      />
      <button
        type="button"
        aria-label={`Add ${count} ${label}`}
        title={`Add ${count} ${label}`}
        disabled={busy}
        onClick={() => onAdd(count)}
        className={ACTION_BUTTON_CLASS}
      >
        <Plus aria-hidden="true" className="h-3.5 w-3.5" />
      </button>
      <span className="text-xs text-muted-foreground">
        {adding ? "Adding…" : removing ? "Removing…" : label}
      </span>
    </div>
  );
}

export function QuizList({
  quizzes,
  onTake,
  onDelete,
  onRegenerate,
  onAddMore,
  onRemove,
  regeneratingNoteId,
  addingMore,
  removing,
}: {
  quizzes: Quiz[];
  onTake: (quiz: Quiz) => void;
  onDelete: (id: string) => void;
  onRegenerate: (noteId: string) => void;
  onAddMore: (noteId: string, quizId: string, kind: Kind, count: number) => void;
  onRemove: (quizId: string, kind: Kind, count: number) => void;
  regeneratingNoteId?: string | null;
  addingMore?: PendingOp;
  removing?: PendingOp;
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
      {quizzes.map((quiz) => {
        const isRegenerating = regeneratingNoteId === quiz.noteId;
        return (
          <Card
            key={quiz._id}
            className="group relative flex flex-col gap-3 overflow-hidden p-4 transition-transform duration-200 hover:-translate-y-0.5"
          >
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
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
              <QuestionCountControl
                quiz={quiz}
                kind="mcq"
                label="questions"
                defaultCount="15"
                available={quiz.mcqs.length}
                adding={addingMore?.quizId === quiz._id && addingMore.kind === "mcq"}
                removing={removing?.quizId === quiz._id && removing.kind === "mcq"}
                onAdd={(count) => onAddMore(quiz.noteId, quiz._id, "mcq", count)}
                onRemove={(count) => onRemove(quiz._id, "mcq", count)}
              />
              <QuestionCountControl
                quiz={quiz}
                kind="saq"
                label="short answers"
                defaultCount="5"
                available={quiz.saqs.length}
                adding={addingMore?.quizId === quiz._id && addingMore.kind === "saq"}
                removing={removing?.quizId === quiz._id && removing.kind === "saq"}
                onAdd={(count) => onAddMore(quiz.noteId, quiz._id, "saq", count)}
                onRemove={(count) => onRemove(quiz._id, "saq", count)}
              />
            </div>
          </Card>
        );
      })}
    </div>
  );
}
