"use client";

import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";

type Mcq = { question: string; options: string[]; correctIndex: number; explanation: string };
type Saq = { question: string; answer: string };

export function QuizTaker({
  mcqs,
  saqs = [],
  onExit,
}: {
  mcqs: Mcq[];
  saqs?: Saq[];
  onExit: () => void;
}) {
  const [choice, setChoice] = useState<Record<number, number>>({});
  const [submitted, setSubmitted] = useState(false);

  const correct = useMemo(
    () => mcqs.reduce((acc, q, i) => acc + (choice[i] === q.correctIndex ? 1 : 0), 0),
    [mcqs, choice]
  );
  const total = mcqs.length;

  function handleRetake() {
    setChoice({});
    setSubmitted(false);
  }

  return (
    <div className="flex flex-col gap-4">
      <Button variant="ghost" size="sm" onClick={onExit}>
        Back to quizzes
      </Button>

      {submitted && (
        <Card className="flex items-center justify-between p-4">
          <div>
            {correct} / {total} ({total ? Math.round((correct / total) * 100) : 0}%)
          </div>
          <Button variant="outline" size="sm" onClick={handleRetake}>
            Retake
          </Button>
        </Card>
      )}

      <ol className="flex flex-col gap-4">
        {mcqs.map((q, i) => {
          const chosen = choice[i];
          return (
            <li key={i}>
              <Card className="flex flex-col gap-2 p-4">
                <p className="font-medium">{q.question}</p>
                <div className="flex flex-col gap-1">
                  {q.options.map((opt, oi) => {
                    const isCorrect = submitted && oi === q.correctIndex;
                    const isWrong = submitted && chosen === oi && oi !== q.correctIndex;
                    return (
                      <button
                        key={oi}
                        type="button"
                        disabled={submitted}
                        onClick={() => setChoice((prev) => ({ ...prev, [i]: oi }))}
                        className={cn(
                          "rounded-md border px-3 py-2 text-left text-sm",
                          chosen === oi && "border-primary",
                          isCorrect && "border-green-600 bg-green-600/10",
                          isWrong && "border-destructive bg-destructive/10"
                        )}
                      >
                        {opt}
                      </button>
                    );
                  })}
                </div>
                {submitted && q.explanation && (
                  <p className="text-sm text-muted-foreground">{q.explanation}</p>
                )}
              </Card>
            </li>
          );
        })}
      </ol>

      {!submitted && (
        <Button onClick={() => setSubmitted(true)} disabled={Object.keys(choice).length === 0}>
          Submit
        </Button>
      )}

      {saqs.length > 0 && (
        <div className="flex flex-col gap-4">
          <h2 className="text-lg font-medium">Short answer questions</h2>
          <ol className="flex flex-col gap-4">
            {saqs.map((q, i) => (
              <li key={i}>
                <Card className="flex flex-col gap-2 p-4">
                  <p className="font-medium">{q.question}</p>
                  <p className="text-sm text-muted-foreground whitespace-pre-wrap">{q.answer}</p>
                </Card>
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}
