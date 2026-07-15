import { cn } from "@/lib/utils";

type Message = {
  role: "user" | "assistant";
  content: string;
  sources?: { noteId: string; noteName: string }[];
  isError?: boolean;
};

export function ChatMessage({ message }: { message: Message }) {
  return (
    <div className={cn("flex", message.role === "user" ? "justify-end" : "justify-start")}>
      <div
        className={cn(
          "max-w-[80%] rounded-lg px-4 py-2 text-sm whitespace-pre-wrap",
          message.role === "user"
            ? "bg-accent-gradient text-white"
            : message.isError
              ? "bg-destructive/10 text-destructive"
              : "bg-muted"
        )}
      >
        {message.content}
        {message.sources && message.sources.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1">
            {message.sources.map((s) => (
              <span key={s.noteId} className="rounded bg-background/50 px-2 py-0.5 text-xs">
                {s.noteName}
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
