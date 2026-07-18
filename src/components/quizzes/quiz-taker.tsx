"use client";

import { useMemo, useState } from "react";
import { AnimatedGradientText } from "@/components/magicui/animated-gradient-text";
import { BorderBeam } from "@/components/magicui/border-beam";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";

type Mcq = { question: string; options: string[]; correctIndex: number; explanation: string };
type Saq = { question: string; answer: string };

export function QuizTaker({
  mcqs,
  saqs = [],
  quizId,
  onExit,
}: {
  mcqs: Mcq[];
  saqs?: Saq[];
  quizId?: string;
  onExit: () => void;
}) {
  const [choice, setChoice] = useState<Record<number, number>>({});
  const [submitted, setSubmitted] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);

  const correct = useMemo(
    () => mcqs.reduce((acc, q, i) => acc + (choice[i] === q.correctIndex ? 1 : 0), 0),
    [mcqs, choice]
  );
  const total = mcqs.length;

  // Persists the attempt for the Analytics quiz-performance card. The score
  // is already shown from local state either way, but a silent drop here
  // would make attempts vanish from Analytics with no explanation — so
  // failures surface an inline notice with a retry. SAQ-only quizzes (total
  // of 0 MCQs) record nothing: short answers aren't auto-graded, so there's
  // no score to save.
  async function persistAttempt() {
    if (!quizId || total === 0) return;
    setSaveFailed(false);
    try {
      const res = await fetch(`/api/quizzes/${quizId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ score: correct, total }),
      });
      if (!res.ok) throw new Error(`save failed: ${res.status}`);
    } catch {
      setSaveFailed(true);
    }
  }

  function handleSubmit() {
    setSubmitted(true);
    void persistAttempt();
  }

  function handleRetake() {
    setChoice({});
    setSubmitted(false);
    setSaveFailed(false);
  }

  return (
    <div className="flex flex-col gap-4">
      <Button variant="ghost" size="sm" onClick={onExit}>
        Back to quizzes
      </Button>

      {submitted && (
        <Card className="relative flex flex-row items-center justify-between overflow-hidden p-5">
          <div>
            <p className="text-sm text-muted-foreground">Your score</p>
            <p className="text-2xl font-semibold">
              {correct} / {total}
            </p>
          </div>
          <div className="flex items-center gap-4">
            {saveFailed && (
              <p className="text-xs text-destructive">
                Score shown, but it couldn&apos;t be saved to your stats.{" "}
                <button type="button" onClick={() => void persistAttempt()} className="underline">
                  Retry
                </button>
              </p>
            )}
            <AnimatedGradientText className="text-2xl font-bold">
              {total ? Math.round((correct / total) * 100) : 0}%
            </AnimatedGradientText>
            <Button variant="outline" size="sm" onClick={handleRetake}>
              Retake
            </Button>
          </div>
          {/* Beam colors come from --color-accent-from/-to (theme tokens). */}
          <BorderBeam />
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
                          "rounded-lg border border-border px-3 py-2 text-left text-sm transition-colors duration-150",
                          !submitted && "hover:border-accent-from/60 hover:bg-accent/40",
                          chosen === oi && "border-accent-from bg-accent/60",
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
        <Button
          onClick={handleSubmit}
          disabled={Object.keys(choice).length === 0}
          className="bg-accent-gradient text-white hover:opacity-90"
        >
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
