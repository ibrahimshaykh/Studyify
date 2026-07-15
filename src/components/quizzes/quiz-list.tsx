import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

type Quiz = { _id: string; noteId: string; noteName?: string; mcqs: unknown[]; saqs: unknown[] };

export function QuizList({
  quizzes,
  onTake,
  onDelete,
}: {
  quizzes: Quiz[];
  onTake: (quiz: Quiz) => void;
  onDelete: (id: string) => void;
}) {
  if (quizzes.length === 0) {
    return <p className="text-sm text-muted-foreground">No quizzes yet — generate one from a note below.</p>;
  }

  return (
    <div className="flex flex-col gap-2">
      {quizzes.map((quiz) => (
        <Card key={quiz._id} className="flex items-center justify-between p-4">
          <div>
            <p className="font-medium">{quiz.noteName ?? "Untitled note"}</p>
            <p className="text-sm text-muted-foreground">
              {quiz.mcqs.length} MCQs · {quiz.saqs.length} short-answer
            </p>
          </div>
          <div className="flex gap-2">
            <Button size="sm" onClick={() => onTake(quiz)}>
              Take quiz
            </Button>
            <Button size="sm" variant="ghost" onClick={() => onDelete(quiz._id)}>
              Delete
            </Button>
          </div>
        </Card>
      ))}
    </div>
  );
}
