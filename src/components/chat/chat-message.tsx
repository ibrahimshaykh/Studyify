import type { StudyifyUIMessage } from "@/lib/chat/ui-message";
import { textOf } from "@/lib/chat/ui-message";
import type { Citation } from "@/lib/rag/types";
import { cn } from "@/lib/utils";
import { SourcesRow } from "./citation-badges";
import { LimitNotice } from "./limit-notice";
import { MarkdownMessage } from "./markdown-content";

/** The citations an assistant message carries (its last `data-citations` part). */
function citationsOf(message: StudyifyUIMessage): Citation[] {
  let citations: Citation[] = [];
  for (const part of message.parts) if (part.type === "data-citations") citations = part.data;
  return citations;
}

/** The reset of a search paused by the embedding limit, when this answer was written without the notes. */
function searchLimitOf(message: StudyifyUIMessage): { resetAt?: string } | null {
  for (const part of message.parts) {
    if (part.type === "data-rate-limit" && part.data.scope === "search") return { resetAt: part.data.resetAt };
  }
  return null;
}

/**
 * One chat bubble. Only text parts are shown (reasoning and other parts never are). The user's own text
 * is shown plain (`whitespace-pre-wrap`, no markdown); the assistant's reply is rendered as Markdown,
 * with inline citation badges and a sources row.
 */
export function ChatMessage({ message }: { message: StudyifyUIMessage }) {
  const text = textOf(message);
  const isUser = message.role === "user";
  // An assistant message holds only data parts until its first token: the thread shows a loader instead.
  if (!isUser && !text) return null;
  const citations = isUser ? [] : citationsOf(message);
  const searchLimit = isUser ? null : searchLimitOf(message);

  return (
    <div
      data-testid={isUser ? "chat-message-user" : "chat-message-assistant"}
      className={cn("flex", isUser ? "justify-end" : "flex-col items-start gap-1.5")}
    >
      {searchLimit && <LimitNotice limit={{ scope: "search", ...searchLimit }} className="max-w-[80%]" />}
      <div
        dir="auto"
        className={cn(
          "max-w-[80%] rounded-2xl px-4 py-2.5 text-sm break-words",
          isUser
            ? "whitespace-pre-wrap rounded-br-md bg-accent-gradient text-white shadow-[0_2px_12px_var(--color-accent-glow)]"
            : "rounded-bl-md border border-border bg-card/70 backdrop-blur-sm",
        )}
      >
        {isUser ? text : <MarkdownMessage text={text} citations={citations} />}
        {!isUser && message.metadata?.truncated && (
          <p className="mt-1 text-xs text-muted-foreground">Reply stopped early.</p>
        )}
        {!isUser && <SourcesRow citations={citations} />}
      </div>
    </div>
  );
}
