"use client";

import { TentacleLoader } from "@/components/ui/tentacle-loader";

/**
 * Progress feedback for AI generation (summaries, quizzes): the tentacle
 * loader plus an expectation-setting hint and an indeterminate sweep bar,
 * so a 10-20 second wait reads as "working" instead of "stuck".
 */
export function GeneratingIndicator({ label, hint }: { label: string; hint: string }) {
  return (
    <div className="relative flex flex-col gap-2 rounded-xl border border-border/60 bg-card/40 p-3">
      <TentacleLoader label={label} />
      <p className="text-xs text-muted-foreground">{hint}</p>
      <div className="h-1 overflow-hidden rounded-full bg-border/40">
        <div className="h-full w-1/3 rounded-full bg-accent-gradient animate-[progress-indeterminate_1.4s_ease-in-out_infinite]" />
      </div>
    </div>
  );
}
