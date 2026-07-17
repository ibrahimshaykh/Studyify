"use client";

import { motion, useReducedMotion } from "framer-motion";
import { useId } from "react";
import { cn } from "@/lib/utils";

// Horizontal anchor of each tentacle inside the 48x64 viewBox.
const TENTACLE_XS = [12, 24, 36];
const SWAY_DURATION_S = 1.9;
const SWAY_STAGGER_S = 0.28;

/**
 * One tentacle's path: anchored at the top, waving through two curve
 * segments. `sway` (-1..1) mirrors the control points, so animating between
 * sway 1 and -1 reads as the strand fluidly waving in water.
 */
export function tentaclePath(x: number, sway: number): string {
  return [
    `M ${x} 2`,
    `C ${x - 6 * sway} 18, ${x + 6 * sway} 34, ${x - 3 * sway} 46`,
    `C ${x - 7 * sway} 55, ${x + 3 * sway} 60, ${x + sway} 62`,
  ].join(" ");
}

/**
 * Loading indicator in place of a spinner: three thin glowing strands that
 * dangle and wave like jellyfish tentacles. Announces itself as a status
 * region; static strands under prefers-reduced-motion.
 */
export function TentacleLoader({
  label = "Loading",
  className,
}: {
  label?: string;
  className?: string;
}) {
  const prefersReducedMotion = useReducedMotion();
  const gradientId = useId();

  return (
    <div role="status" aria-label={label} className={cn("flex items-center gap-3", className)}>
      <svg
        viewBox="0 0 48 64"
        aria-hidden="true"
        className="h-10 w-8 overflow-visible drop-shadow-[0_0_6px_var(--color-accent-glow)]"
      >
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--color-accent-from)" />
            <stop offset="100%" stopColor="var(--color-accent-to)" />
          </linearGradient>
        </defs>
        {TENTACLE_XS.map((x, i) => {
          const shared = {
            stroke: `url(#${gradientId})`,
            strokeWidth: 2,
            strokeLinecap: "round" as const,
            fill: "none",
          };
          if (prefersReducedMotion) {
            return <path key={x} d={tentaclePath(x, i % 2 === 0 ? 0.6 : -0.6)} {...shared} />;
          }
          return (
            <motion.path
              key={x}
              {...shared}
              initial={{ d: tentaclePath(x, 1) }}
              animate={{ d: [tentaclePath(x, 1), tentaclePath(x, -1), tentaclePath(x, 1)] }}
              transition={{
                duration: SWAY_DURATION_S,
                repeat: Infinity,
                ease: "easeInOut",
                delay: i * SWAY_STAGGER_S,
              }}
            />
          );
        })}
      </svg>
      <span className="text-sm text-muted-foreground">{label}…</span>
    </div>
  );
}
