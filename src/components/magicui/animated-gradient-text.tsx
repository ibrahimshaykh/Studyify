import { cn } from "@/lib/utils";
import type { ReactNode } from "react";

export function AnimatedGradientText({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "bg-[linear-gradient(90deg,var(--color-accent-from),var(--color-accent-to),var(--color-accent-from))]",
        "bg-[length:200%_auto] bg-clip-text text-transparent",
        "animate-[gradient-move_4s_linear_infinite]",
        className,
      )}
    >
      {children}
    </span>
  );
}
