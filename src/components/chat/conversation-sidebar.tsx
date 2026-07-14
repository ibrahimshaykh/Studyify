import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type ConversationSummary = { _id: string; title: string; updatedAt: string };

export function ConversationSidebar({
  conversations,
  activeId,
  onSelect,
  onNew,
  onDelete,
}: {
  conversations: ConversationSummary[];
  activeId: string | null;
  onSelect: (id: string) => void;
  onNew: () => void;
  onDelete: (id: string) => void;
}) {
  return (
    <div className="flex w-64 flex-col gap-2 border-r p-3">
      <Button onClick={onNew} className="mb-2">
        New chat
      </Button>
      {conversations.map((c) => (
        <div
          key={c._id}
          className={cn(
            "flex items-center justify-between rounded-md px-2 py-1.5 text-sm hover:bg-accent",
            c._id === activeId && "bg-accent"
          )}
        >
          <button onClick={() => onSelect(c._id)} className="flex-1 truncate text-left">
            {c.title}
          </button>
          <button onClick={() => onDelete(c._id)} className="text-muted-foreground hover:text-destructive">
            ×
          </button>
        </div>
      ))}
    </div>
  );
}
