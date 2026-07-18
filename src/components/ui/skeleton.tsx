import { cn } from "@/lib/utils";

/** Shimmering placeholder block shown where real content is still loading. */
export function Skeleton({ className }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={cn("animate-pulse rounded-xl border border-border/40 bg-muted/30", className)}
    />
  );
}
