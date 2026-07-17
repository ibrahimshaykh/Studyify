"use client";

import {
  AnimatePresence,
  motion,
  useReducedMotion,
  useSpring,
} from "framer-motion";
import { useRef, useState } from "react";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";

/**
 * Tilt (degrees) for a pointer at (x, y) inside an element of (width,
 * height): zero at the center, the near edge rising toward the viewer at the
 * bounds, clamped to +/- maxDeg even if the pointer strays outside. Returns
 * zero tilt for a zero-sized element (jsdom, unmounted).
 */
export function tiltFromPointer(
  x: number,
  y: number,
  width: number,
  height: number,
  maxDeg: number,
): { rotateX: number; rotateY: number } {
  if (width <= 0 || height <= 0) return { rotateX: 0, rotateY: 0 };
  const nx = Math.min(1, Math.max(-1, (x / width) * 2 - 1));
  const ny = Math.min(1, Math.max(-1, (y / height) * 2 - 1));
  return { rotateX: ny * maxDeg, rotateY: nx * maxDeg };
}

const TILT_MAX_DEG = 5;
// High damping on purpose: the card should settle with one soft organic
// wobble, never a springy rubber-band bounce.
const TILT_SPRING = { stiffness: 220, damping: 24, mass: 0.6 };
const GLOW_RADIUS_PX = 140;
const RIPPLE_DURATION_S = 0.9;
// Idle float: a slow bob like a jellyfish holding position in still water.
const FLOAT_DISTANCE_PX = 5;
const FLOAT_DURATION_S = 5;

type Ripple = { id: number; x: number; y: number };

/**
 * A Card with jellyfish-membrane physics: a bioluminescent border glow that
 * follows the cursor along the edges, a squishy high-damping tilt toward the
 * pointer, and a localized ripple spreading from each click like a
 * disturbance in still water. Optionally floats with a slow idle bob
 * (`float`, staggered across siblings via `floatDelay`). Tilt, ripple, and
 * float are skipped under prefers-reduced-motion; the glow is direct cursor
 * feedback, not an animation, so it stays.
 */
export function GlowCard({
  children,
  className,
  float = false,
  floatDelay = 0,
  ...props
}: React.ComponentProps<typeof Card> & { float?: boolean; floatDelay?: number }) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const prefersReducedMotion = useReducedMotion();
  const rotateX = useSpring(0, TILT_SPRING);
  const rotateY = useSpring(0, TILT_SPRING);
  const [ripples, setRipples] = useState<Ripple[]>([]);
  const rippleId = useRef(0);

  function handlePointerMove(event: React.PointerEvent<HTMLDivElement>) {
    const wrapper = wrapperRef.current;
    if (!wrapper) return;
    const rect = wrapper.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    // CSS vars go straight onto the element -- no React state, no re-render
    // per mousemove.
    wrapper.style.setProperty("--glow-x", `${x}px`);
    wrapper.style.setProperty("--glow-y", `${y}px`);
    if (!prefersReducedMotion) {
      const tilt = tiltFromPointer(x, y, rect.width, rect.height, TILT_MAX_DEG);
      rotateX.set(tilt.rotateX);
      rotateY.set(tilt.rotateY);
    }
  }

  function handlePointerLeave() {
    rotateX.set(0);
    rotateY.set(0);
  }

  function handleClick(event: React.MouseEvent<HTMLDivElement>) {
    if (prefersReducedMotion) return;
    const wrapper = wrapperRef.current;
    if (!wrapper) return;
    const rect = wrapper.getBoundingClientRect();
    const id = rippleId.current++;
    setRipples((current) => [
      ...current,
      { id, x: event.clientX - rect.left, y: event.clientY - rect.top },
    ]);
  }

  const floating = float && !prefersReducedMotion;

  return (
    <motion.div
      ref={wrapperRef}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      onClick={handleClick}
      style={
        prefersReducedMotion
          ? undefined
          : { rotateX, rotateY, transformPerspective: 800 }
      }
      // The y bob rides alongside the tilt springs -- separate transform
      // channels, so they never fight.
      animate={floating ? { y: [0, -FLOAT_DISTANCE_PX, 0] } : undefined}
      transition={
        floating
          ? {
              duration: FLOAT_DURATION_S,
              repeat: Infinity,
              ease: "easeInOut",
              delay: floatDelay,
            }
          : undefined
      }
      className="group/glow relative h-full rounded-xl"
    >
      <Card className={cn("relative h-full overflow-hidden", className)} {...props}>
        {children}
        {/* Click ripples live inside the card so they clip to its corners. */}
        {!prefersReducedMotion && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 overflow-hidden rounded-xl"
          >
            <AnimatePresence>
              {ripples.map((ripple) => (
                <motion.span
                  key={ripple.id}
                  className="absolute rounded-full"
                  style={{
                    left: ripple.x,
                    top: ripple.y,
                    width: 12,
                    height: 12,
                    x: "-50%",
                    y: "-50%",
                    // A thin expanding ring, not a filled disc -- content
                    // under the ripple must stay readable while it passes.
                    background:
                      "radial-gradient(circle, transparent 62%, var(--color-accent-glow) 74%, transparent 86%)",
                  }}
                  initial={{ scale: 0, opacity: 0.5 }}
                  animate={{ scale: 22, opacity: 0 }}
                  transition={{ duration: RIPPLE_DURATION_S, ease: [0.2, 0.6, 0.3, 1] }}
                  onAnimationComplete={() =>
                    setRipples((current) => current.filter((r) => r.id !== ripple.id))
                  }
                />
              ))}
            </AnimatePresence>
          </span>
        )}
      </Card>
      {/* Cursor-tracking bioluminescent border: a radial glow that only
          exists as a 1.5px ring, gliding along the card edge under the
          pointer. The ring shape uses the exact inline webkit mask-composite
          pattern proven by BorderBeam -- Tailwind's bare `mask`/
          `mask-composite` arbitrary classes silently fail to compose in
          Chrome, which painted the full gradient across the card face and
          made text unreadable. Never reintroduce the class-based mask here. */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 rounded-xl opacity-0 transition-opacity duration-300 group-hover/glow:opacity-100"
        style={{
          padding: "1.5px",
          WebkitMask: "linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0)",
          WebkitMaskComposite: "xor",
          maskComposite: "exclude",
          background: `radial-gradient(${GLOW_RADIUS_PX}px circle at var(--glow-x, 50%) var(--glow-y, 50%), var(--color-accent-from), var(--color-accent-to) 45%, transparent 75%)`,
        }}
      />
    </motion.div>
  );
}
