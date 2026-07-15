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
    return <p className="text-sm text-muted-foreground">No quizzes yet — generate one from a note below.</p>;
  }

  return (
    <div className="flex flex-col gap-2">
      {quizzes.map((quiz) => {
        const isRegenerating = regeneratingNoteId === quiz.noteId;
        const addingMcq = addingMore?.quizId === quiz._id && addingMore.kind === "mcq";
        const addingSaq = addingMore?.quizId === quiz._id && addingMore.kind === "saq";
        return (
          <Card key={quiz._id} className="flex items-center justify-between p-4">
            <div>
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
