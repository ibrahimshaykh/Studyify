"use client";

import { motion, useReducedMotion } from "framer-motion";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

/**
 * Shared entrance for every dashboard page, timed like a jellyfish
 * propulsion stroke: the panel rises and scales up on an underdamped spring
 * — one soft overshoot-and-contract pulse — while opacity and blur dissolve
 * on fast tweens. Re-triggered on each route change (keyed by pathname);
 * the spring settles well under half a second, so it never makes the app
 * feel slower.
 */
export function PageEnter({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const prefersReducedMotion = useReducedMotion();

  if (prefersReducedMotion) {
    return <>{children}</>;
  }

  return (
    <motion.div
      key={pathname}
      // Opacity + transform ONLY -- both compositor-animated. An earlier
      // version also animated filter: blur, which forced a repaint of the
      // entire page tree every frame of every navigation and made route
      // changes feel slow.
      initial={{ opacity: 0, y: 14, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{
        // Underdamped on purpose: the slight scale overshoot then settle IS
        // the propulsion contraction.
        default: { type: "spring", stiffness: 320, damping: 21, mass: 0.8 },
        opacity: { duration: 0.25, ease: "easeOut" },
      }}
    >
      {children}
    </motion.div>
  );
}
