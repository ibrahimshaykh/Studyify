import type { Variants } from "framer-motion";

/**
 * Shared "rises into view" stagger pair for whileInView sections: a
 * container that staggers its children in, and an item that lifts + scales
 * + dissolves from blur. Originally FinalCta's closing-beat animation;
 * shared with LowPowerFeatureGrid so both of the marketing page's
 * reveal-on-scroll sections read as the same system.
 */
export const revealContainer: Variants = {
  hidden: {},
  visible: { transition: { staggerChildren: 0.18, delayChildren: 0.1 } },
};

export const revealItem: Variants = {
  hidden: { opacity: 0, y: 48, scale: 0.94, filter: "blur(8px)" },
  visible: {
    opacity: 1,
    y: 0,
    scale: 1,
    filter: "blur(0px)",
    transition: { type: "spring", stiffness: 110, damping: 18 },
  },
};
