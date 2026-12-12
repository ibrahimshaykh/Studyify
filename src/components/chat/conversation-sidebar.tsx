import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

export type ConversationSummary = { _id: string; title: string; updatedAt: string };

export function ConversationSidebar({
  conversations,
  activeId,
  onSelect,
  onNew,
  onDelete,
  loading = false,
  className,
}: {
  conversations: ConversationSummary[];
  activeId: string | null;
  onSelect: (id: string) => void;
  onNew: () => void;
  onDelete: (id: string) => void;
  loading?: boolean;
  className?: string;
}) {
  return (
    <nav
      aria-label="Conversations"
      className={cn(
        "flex w-64 shrink-0 flex-col gap-1.5 overflow-y-auto border-r border-border p-3",
        className
      )}
    >
      <Button onClick={onNew} className="mb-2 bg-accent-gradient text-white hover:opacity-90">
        New chat
      </Button>
      {loading &&
        conversations.length === 0 &&
        Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-9 w-full rounded-lg" />)}
      {conversations.map((c) => {
        const isActive = c._id === activeId;
        return (
          <div
            key={c._id}
            className={cn(
              "group relative flex items-center justify-between gap-1 rounded-lg border border-transparent px-2.5 py-2 text-sm transition-colors duration-150 hover:border-border hover:bg-accent/50",
              isActive && "border-border bg-accent",
            )}
          >
            {/* Accent tick marking the active conversation, echoing the
                sidebar nav's active treatment. */}
            {isActive && (
              <span
                aria-hidden="true"
                className="absolute inset-y-2 left-0 w-0.5 rounded-full bg-accent-gradient"
              />
            )}
            <button
              type="button"
              onClick={() => onSelect(c._id)}
              aria-current={isActive || undefined}
              title={c.title}
              dir="auto"
              className="flex-1 truncate rounded-sm text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-from/60"
            >
              {c.title}
            </button>
            <button
              type="button"
              onClick={() => onDelete(c._id)}
              aria-label={`Delete ${c.title}`}
              className="rounded-sm text-muted-foreground opacity-0 transition-opacity duration-150 hover:text-destructive focus:outline-none focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-accent-from/60 group-hover:opacity-100"
            >
              <X aria-hidden="true" className="h-3.5 w-3.5" />
            </button>
          </div>
        );
      })}
    </nav>
  );
}
