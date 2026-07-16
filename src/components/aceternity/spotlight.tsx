import { cn } from "@/lib/utils";

export function Spotlight({ className }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        "pointer-events-none absolute -z-10 h-[60rem] w-[60rem] rounded-full blur-3xl",
        "bg-[radial-gradient(closest-side,var(--color-accent-from)_0%,var(--color-accent-to)_45%,transparent_70%)]",
        "opacity-20 dark:opacity-30",
        className,
      )}
    />
  );
}
