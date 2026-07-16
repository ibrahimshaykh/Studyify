"use client";

import { motion, useScroll, useSpring, useTransform } from "framer-motion";
import { useRef } from "react";
import { BorderBeam } from "@/components/magicui/border-beam";

const FEATURES = [
  { title: "AI-grounded chat", body: "Ask questions over your own notes and get cited, sourced answers." },
  { title: "Instant summaries", body: "One-click summaries of long documents, exportable to PDF or CSV." },
  { title: "Adaptive quizzes", body: "MCQ and short-answer quizzes generated from what you've uploaded." },
  { title: "Study analytics", body: "Track your streak, activity, and get an AI study coach's take on your progress." },
];

// Explicit start/end of the elliptical path, as an angle around the center
// (0 = due right, PI/2 = due bottom, PI = due left, measuring the same way
// screen X/Y are derived below). Bottom-right is between "right" and
// "bottom", so a start angle around 55deg lands there; center-left is
// exactly PI (due left, y=0 -> vertically centered).
const THETA_START = (55 * Math.PI) / 180; // bottom-right
const THETA_END = Math.PI; // center-left

const ELLIPSE_A = 420; // horizontal radius (px) -- clamped into the viewport below
const ELLIPSE_B = 220; // vertical radius (px)

/**
 * Eases progress so the card spends less relative time at the very start/end
 * of its path (where it's fading in/out anyway) and more time mid-path where
 * it's fully visible -- a standard ease-in-out, applied on top of the
 * explicit start/end angles rather than a fixed dwell point, since the path
 * here is a directed arc (start -> end), not a closed loop.
 */
function easeInOut(t: number): number {
  return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
}

function FeatureOrbitCard({
  feature,
  index,
  total,
  progress,
}: {
  feature: (typeof FEATURES)[number];
  index: number;
  total: number;
  progress: import("framer-motion").MotionValue<number>;
}) {
  const windowSize = 1 / total;
  const start = index * windowSize;
  const end = start + windowSize;

  // 0 at the very start of this card's window (still off-screen at
  // THETA_START, 0 opacity), 1 at the very end (faded out at THETA_END).
  const localT = useTransform(progress, [start, end], [0, 1], { clamp: true });
  const easedT = useTransform(localT, easeInOut);

  // theta sweeps from THETA_START (bottom-right) to THETA_END (center-left)
  // over this card's whole window -- an explicit directed arc, not a loop.
  const theta = useTransform(easedT, [0, 1], [THETA_START, THETA_END]);

  const rawX = useTransform(theta, (a) => Math.cos(a) * ELLIPSE_A);
  const rawY = useTransform(theta, (a) => Math.sin(a) * ELLIPSE_B);
  // Biggest and most "in front" at the very end of its path (center-left,
  // where it's about to hand off to the next card), smallest/furthest back
  // where it spawns (bottom-right, still fading in).
  const rawScale = useTransform(easedT, [0, 1], [0.55, 1.05]);
  const zIndex = useTransform(easedT, (t) => (t > 0.15 ? 5 : -20));

  // Springs give a touch of "settle" bounce while remaining scroll-driven.
  const xSpring = useSpring(rawX, { stiffness: 110, damping: 26 });
  const ySpring = useSpring(rawY, { stiffness: 110, damping: 26 });
  const scale = useSpring(rawScale, { stiffness: 110, damping: 26 });

  // Bake the card's own -50%/-50% self-centering directly into the same x/y
  // motion values, and clamp the final screen position so the card can never
  // sit further than 44% of the viewport width/height from center -- it
  // always stays fully on-screen once visible, regardless of ellipse size.
  const x = useTransform(xSpring, (v) => `calc(-50% + clamp(-44vw, ${v}px, 44vw))`);
  const y = useTransform(ySpring, (v) => `calc(-50% + clamp(-40vh, ${v}px, 40vh))`);

  // 0 (invisible, off-screen at bottom-right) until the card starts entering,
  // full opacity through the middle of its path, fading out again before the
  // next card's window begins.
  const opacity = useTransform(localT, [0, 0.15, 0.85, 1], [0, 1, 1, 0]);

  return (
    <motion.div
      style={{ x, y, scale, opacity, zIndex }}
      className="absolute left-1/2 top-1/2 w-80 rounded-[3.5rem] border bg-card p-8 text-left shadow-[inset_0_1px_1px_rgba(255,255,255,0.2),0_20px_40px_rgba(0,0,0,0.35)] [background-image:radial-gradient(circle_at_28%_22%,color-mix(in_oklch,var(--card),white_14%),var(--card)_60%,color-mix(in_oklch,var(--card),black_10%)_100%)]"
    >
      <BorderBeam />
      <h2 className="text-lg font-semibold">{feature.title}</h2>
      <p className="mt-2 text-base text-muted-foreground">{feature.body}</p>
    </motion.div>
  );
}

export function FeatureGrid() {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const { scrollYProgress } = useScroll({
    target: wrapperRef,
    offset: ["start start", "end end"],
  });

  return (
    <div ref={wrapperRef} className="relative mt-24 w-full" style={{ height: `${FEATURES.length * 180}vh` }}>
      <div className="sticky top-0 flex h-screen items-center justify-center overflow-hidden">
        {FEATURES.map((feature, index) => (
          <FeatureOrbitCard
            key={feature.title}
            feature={feature}
            index={index}
            total={FEATURES.length}
            progress={scrollYProgress}
          />
        ))}
      </div>
    </div>
  );
}
