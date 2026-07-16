"use client";

import { cn } from "@/lib/utils";
import type { ComponentProps } from "react";

export function ShimmerButton({ className, children, ...props }: ComponentProps<"button">) {
  return (
    <button
      {...props}
      className={cn(
        "group relative inline-flex items-center justify-center overflow-hidden rounded-full px-6 py-3",
        "font-medium text-white shadow-lg transition-transform hover:scale-[1.02] active:scale-[0.98]",
        "bg-[linear-gradient(90deg,var(--color-accent-from),var(--color-accent-to))]",
        "disabled:pointer-events-none disabled:opacity-50",
        className,
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "absolute inset-0 -translate-x-full bg-[linear-gradient(110deg,transparent,rgba(255,255,255,0.35),transparent)]",
          "group-hover:animate-[shimmer_1.2s_ease-in-out]",
        )}
      />
      <span className="relative">{children}</span>
    </button>
  );
}
