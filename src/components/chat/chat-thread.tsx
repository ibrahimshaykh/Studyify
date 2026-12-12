"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { ChatStatus } from "ai";
import { ArrowDown, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { TentacleLoader } from "@/components/ui/tentacle-loader";
import type { StudyifyUIMessage } from "@/lib/chat/ui-message";
import { textOf } from "@/lib/chat/ui-message";
import { ChatMessage } from "./chat-message";

/** Within this many px of the bottom counts as "at the bottom" (auto-scroll follows). */
const BOTTOM_SLACK_PX = 48;

function isAtBottom(el: HTMLElement): boolean {
  return el.scrollHeight - el.scrollTop - el.clientHeight <= BOTTOM_SLACK_PX;
}

/**
 * The message log: a polite live region that follows new output while the reader is at the bottom,
 * stops following when they scroll up, and resumes once they are back at the bottom.
 */
export function ChatThread({
  messages,
  status,
  errorText,
  onRetry,
  loading = false,
  limitNotice,
}: {
  messages: StudyifyUIMessage[];
  status: ChatStatus;
  errorText: string | null;
  /** Shown as a Retry button on the error banner when given. */
  onRetry?: () => void;
  loading?: boolean;
  /** When the error is a reached limit: shown instead of the error banner (it has its own Retry). */
  limitNotice?: ReactNode;
}) {
  const logRef = useRef<HTMLDivElement>(null);
  const followRef = useRef(true);
  const [atBottom, setAtBottom] = useState(true);

  // Follow the newest output (instant, so reduced-motion users never get animated scrolling).
  useEffect(() => {
    const el = logRef.current;
    if (el && followRef.current) el.scrollTop = el.scrollHeight;
  }, [messages, status, errorText]);

  function onScroll() {
    const el = logRef.current;
    if (!el) return;
    const bottom = isAtBottom(el);
    followRef.current = bottom;
    setAtBottom(bottom);
  }

  function jumpToLatest() {
    const el = logRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    followRef.current = true;
    setAtBottom(true);
  }

  const busy = status === "submitted" || status === "streaming";
  const last = messages.at(-1);
  // Waiting for the first token: nothing visible from the assistant yet.
  const thinking = busy && (last?.role !== "assistant" || !textOf(last));

  return (
    <div className="relative min-h-0 flex-1">
      <div
        ref={logRef}
        role="log"
        aria-live="polite"
        aria-label="Conversation"
        aria-busy={busy || loading}
        onScroll={onScroll}
        className="h-full space-y-3 overflow-y-auto pr-1"
      >
        {loading ? (
          <div data-testid="thread-skeleton" className="space-y-3">
            <Skeleton className="ml-auto h-10 w-2/5 rounded-2xl" />
            <Skeleton className="h-20 w-3/5 rounded-2xl" />
            <Skeleton className="ml-auto h-10 w-1/3 rounded-2xl" />
          </div>
        ) : (
          <>
            {messages.length === 0 && !busy && (
              <p className="mx-auto mt-10 max-w-sm text-center text-sm text-muted-foreground">
                Ask anything about your notes. Answers cite the notes they come from.
              </p>
            )}
            {messages.map((m) => (
              <ChatMessage key={m.id} message={m} />
            ))}
            {thinking && <TentacleLoader label="Thinking" className="px-2" />}
          </>
        )}
        {errorText && !busy && limitNotice}
        {errorText && !busy && !limitNotice && (
          <div
            role="alert"
            className="flex items-center justify-between gap-3 rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
          >
            <span dir="auto">{errorText}</span>
            {onRetry && (
              <Button variant="destructive" size="sm" onClick={onRetry}>
                <RotateCcw aria-hidden="true" />
                Retry
              </Button>
            )}
          </div>
        )}
      </div>
      {!atBottom && (
        <button
          type="button"
          onClick={jumpToLatest}
          className="absolute bottom-2 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-full border border-border bg-card/80 px-3 py-1 text-xs text-foreground shadow-md backdrop-blur-md transition-colors duration-150 hover:border-accent-from/60 focus:outline-none focus-visible:border-accent-from/60"
        >
          <ArrowDown aria-hidden="true" className="h-3.5 w-3.5" />
          Jump to latest
        </button>
      )}
    </div>
  );
}
