import { BrainCircuit } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

type Quiz = { _id: string; noteId: string; noteName?: string; mcqs: unknown[]; saqs: unknown[] };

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
  onAddMore: (noteId: string, quizId: string, kind: "mcq" | "saq") => void;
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
      {quizzes.map((quiz) => {
        const isRegenerating = regeneratingNoteId === quiz.noteId;
        const addingMcq = addingMore?.quizId === quiz._id && addingMore.kind === "mcq";
        const addingSaq = addingMore?.quizId === quiz._id && addingMore.kind === "saq";
        return (
          <Card
            key={quiz._id}
            className="group relative flex flex-row items-center justify-between gap-3 overflow-hidden p-4 transition-transform duration-200 hover:-translate-y-0.5"
          >
            <span
              aria-hidden="true"
              className="absolute inset-x-0 top-0 h-0.5 bg-accent-gradient opacity-0 transition-opacity duration-200 group-hover:opacity-100"
            />
            <div className="min-w-0">
              <p className="font-medium">{quiz.noteName ?? "Untitled note"}</p>
              <p className="text-sm text-muted-foreground">
                {quiz.mcqs.length} MCQs · {quiz.saqs.length} short-answer
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" onClick={() => onTake(quiz)}>
                Take quiz
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={addingMcq}
                onClick={() => onAddMore(quiz.noteId, quiz._id, "mcq")}
              >
                {addingMcq ? "Adding…" : "Add 10 more MCQs"}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={addingSaq}
                onClick={() => onAddMore(quiz.noteId, quiz._id, "saq")}
              >
                {addingSaq ? "Adding…" : "Add 5 more SAQs"}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={isRegenerating}
                onClick={() => onRegenerate(quiz.noteId)}
              >
                {isRegenerating ? "Regenerating…" : "Regenerate"}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => onDelete(quiz._id)}>
                Delete
              </Button>
            </div>
          </Card>
        );
      })}
    </div>
  );
}
