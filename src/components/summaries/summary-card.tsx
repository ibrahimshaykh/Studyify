import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

type Summary = {
  _id: string;
  noteId: string;
  noteName?: string;
  content: string;
  updatedAt: string;
  truncated?: boolean;
};

export function SummaryCard({
  summary,
  onDownloadPdf,
  onDownloadCsv,
  onDelete,
  onRegenerate,
  isRegenerating = false,
}: {
  summary: Summary;
  onDownloadPdf: (summary: Summary) => void;
  onDownloadCsv: (summary: Summary) => void;
  onDelete: (id: string) => void;
  onRegenerate: (noteId: string) => void;
  isRegenerating?: boolean;
}) {
  return (
    <Card className="group relative flex flex-col gap-2 overflow-hidden p-4 transition-transform duration-200 hover:-translate-y-0.5">
      <span
        aria-hidden="true"
        className="absolute inset-x-0 top-0 h-0.5 bg-accent-gradient opacity-0 transition-opacity duration-200 group-hover:opacity-100"
      />
      <div className="flex items-center justify-between">
        <h3 className="font-medium">{summary.noteName ?? "Untitled note"}</h3>
        <Button variant="ghost" size="sm" onClick={() => onDelete(summary._id)}>
          Delete
        </Button>
      </div>
      {summary.truncated && (
        <p className="text-xs text-muted-foreground">
          Note: source was long; this summary covers the first part.
        </p>
      )}
      <p className="line-clamp-3 text-sm text-muted-foreground whitespace-pre-wrap">{summary.content}</p>
      <div className="flex gap-2">
        <Button size="sm" onClick={() => onDownloadPdf(summary)}>
          Download PDF
        </Button>
        <Button size="sm" variant="outline" onClick={() => onDownloadCsv(summary)}>
          Download CSV
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={isRegenerating}
          onClick={() => onRegenerate(summary.noteId)}
        >
          {isRegenerating ? "Regenerating…" : "Regenerate"}
        </Button>
      </div>
    </Card>
  );
}
