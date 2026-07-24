"use client";

import { Canvas } from "@react-three/fiber";
import { motion, useReducedMotion } from "framer-motion";
import { useTheme } from "next-themes";
import { JellyfishSwarm } from "@/components/marketing/jellyfish-swarm";
import { resolveAccentColors } from "@/components/marketing/accent-colors";
import { useIsLowPowerDevice } from "@/components/marketing/use-low-power-device";

/**
 * The auth screens' living background: the same jellyfish river that swims
 * behind the landing page, in a minimal standalone canvas — no scroll
 * wiring, no bloom/postprocessing, no glass hero, just the instanced swarm
 * (single draw call) drifting behind the sign-in/sign-up card with its
 * cursor light and hover repulsion intact. Fades in on mount; skipped
 * entirely under prefers-reduced-motion (the layout's Spotlight still
 * provides a static glow there).
 */
export function AuthBackdrop() {
  const prefersReducedMotion = useReducedMotion();
  const { resolvedTheme } = useTheme();
  const { from, to } = resolveAccentColors(resolvedTheme);
  const isLowPower = useIsLowPowerDevice();

  if (prefersReducedMotion) {
    return null;
  }

  return (
    // NOT pointer-events-none: R3F reads cursor position from events on the
    // canvas itself, and content stacked above still receives its own
    // events first -- so the swarm reacts to the cursor in the open space
    // around the auth card without ever intercepting clicks meant for it.
    <motion.div
      aria-hidden="true"
      className="fixed inset-0 -z-10"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 1.4, ease: "easeOut" }}
    >
      {/* dpr matches the marketing hero's established ceiling (2x is the
          perceptual limit before extra resolution stops being visible) --
          was capped at 1.5 here specifically, reading soft/blurry next to
          the hero's crispness for no real perf reason on this much simpler,
          single-swarm, no-postprocessing scene. */}
      {/* Bright ambient (matches the marketing hero's 1.1) so every bell
          reads at full, even colour regardless of distance from the point
          lights -- was 0.15, dim enough that instances away from the
          cursor's point light fell back almost to black, making the swarm
          look patchy/inconsistent instead of one uniformly coloured field. */}
      <Canvas camera={{ position: [0, 0, 5.5] }} dpr={[1, 2]}>
        <ambientLight intensity={1.1} />
        <pointLight position={[5, 5, 5]} intensity={0.35} color={to} />
        <pointLight position={[-5, -3, 2]} intensity={0.25} color={from} />
        <JellyfishSwarm accentFrom={from} accentTo={to} isLowPower={isLowPower} />
      </Canvas>
    </motion.div>
  );
}
