import { cn } from "@/lib/utils";

type Message = {
  role: "user" | "assistant";
  content: string;
  sources?: { noteId: string; noteName: string }[];
  isError?: boolean;
  pending?: boolean;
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
        {message.role === "assistant" && message.pending ? (
          <span className="flex items-center gap-1 py-1">
            <span className="size-1.5 animate-bounce rounded-full bg-muted-foreground [animation-delay:-0.3s]" />
            <span className="size-1.5 animate-bounce rounded-full bg-muted-foreground [animation-delay:-0.15s]" />
            <span className="size-1.5 animate-bounce rounded-full bg-muted-foreground" />
          </span>
        ) : (
          <>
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
          </>
        )}
      </div>
    </div>
  );
}
