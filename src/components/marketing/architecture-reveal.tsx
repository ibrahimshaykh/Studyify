"use client";

import { motion, useReducedMotion } from "framer-motion";
import type { ReactNode } from "react";

const REVEAL_DURATION_S = 3.2;

/**
 * Wraps a piece of text with a brief "rendering in" dissolve on mount — a
 * slight blur + rising opacity, no wrapping box/outline — so it reads as the
 * text itself assembling, echoing the 3D hero's wireframe load-in without
 * drawing an unrelated rectangle around whatever else sits nearby in layout.
 */
export function ArchitectureReveal({ children, className }: { children: ReactNode; className?: string }) {
  const prefersReducedMotion = useReducedMotion();

  if (prefersReducedMotion) {
    return <div className={className}>{children}</div>;
  }

  return (
    <motion.div
      className={className}
      initial={{ opacity: 0, filter: "blur(6px)" }}
      animate={{ opacity: 1, filter: "blur(0px)" }}
      transition={{ duration: REVEAL_DURATION_S, ease: "easeOut" }}
    >
      {children}
    </motion.div>
  );
}
