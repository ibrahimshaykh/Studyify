"use client";

import { motion, useReducedMotion } from "framer-motion";
import type { ReactNode } from "react";

const REVEAL_DURATION_S = 3.2;

/**
 * Wraps a section of the landing page with a brief wireframe/outline overlay
 * on mount, then dissolves into the real content — extending the "the app is
 * visibly assembling itself" feel from the 3D hero's wireframe load-in to the
 * rest of the page (nav, hero copy), synced to the same ~3.2s window.
 */
export function ArchitectureReveal({ children, className }: { children: ReactNode; className?: string }) {
  const prefersReducedMotion = useReducedMotion();

  if (prefersReducedMotion) {
    return <div className={className}>{children}</div>;
  }

  return (
    <motion.div className={`relative ${className ?? ""}`}>
      <motion.div
        aria-hidden="true"
        initial={{ opacity: 1 }}
        animate={{ opacity: 0 }}
        transition={{ duration: REVEAL_DURATION_S, ease: "easeOut" }}
        className="pointer-events-none absolute inset-0 rounded-xl border border-dashed border-foreground/30 bg-foreground/[0.03]"
        style={{
          backgroundImage:
            "repeating-linear-gradient(45deg, currentColor 0, currentColor 1px, transparent 0, transparent 8px)",
          color: "var(--foreground)",
          opacity: 0.06,
        }}
      />
      <motion.div
        initial={{ opacity: 0.15 }}
        animate={{ opacity: 1 }}
        transition={{ duration: REVEAL_DURATION_S, ease: "easeOut" }}
      >
        {children}
      </motion.div>
    </motion.div>
  );
}
