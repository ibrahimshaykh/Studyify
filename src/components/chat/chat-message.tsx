import { cn } from "@/lib/utils";

type Message = {
  role: "user" | "assistant";
  content: string;
  sources?: { noteId: string; noteName: string }[];
  noNotesMatched?: boolean;
  isError?: boolean;
};

export function ChatMessage({ message }: { message: Message }) {
  return (
    <div className={cn("flex", message.role === "user" ? "justify-end" : "justify-start")}>
      <div
        className={cn(
          "max-w-[80%] rounded-2xl px-4 py-2.5 text-sm whitespace-pre-wrap",
          message.role === "user"
            ? "rounded-br-md bg-accent-gradient text-white shadow-[0_2px_12px_var(--color-accent-glow)]"
            : message.isError
              ? "rounded-bl-md border border-destructive/30 bg-destructive/10 text-destructive"
              : "rounded-bl-md border border-border bg-card/70 backdrop-blur-sm",
        )}
      >
        {message.content}
        {message.sources && message.sources.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1">
            {message.sources.map((s) => (
              <span
                key={s.noteId}
                className="rounded-md border border-border bg-background/60 px-2 py-0.5 text-xs text-muted-foreground"
              >
                {s.noteName}
              </span>
            ))}
          </div>
        )}
        {/* Distinguishes "grounded in your notes" (source chips above) from
            "your notes exist but nothing matched this question" -- without
            this, both looked identical and there was no way to tell whether
            an answer actually used your notes at all. */}
        {message.noNotesMatched && (
          <p className="mt-2 text-xs italic text-muted-foreground">
            No closely matching notes found — answered from general knowledge.
          </p>
        )}
      </div>
    </div>
  );
}
