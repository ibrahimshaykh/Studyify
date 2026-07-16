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

const RADIUS_X = 340;
const RADIUS_Y = 70;

// How strongly scroll progress "dwells" near the front-facing midpoint of
// each card's window (t=0.5) versus rushing through the rest of the orbit.
// Must stay below 1/(2*PI) (~0.159) to keep the mapping monotonic.
const FRONT_DWELL = 0.13;

/**
 * Slows down the effective rate of progress right around t=0.5 (front-facing)
 * and speeds it up elsewhere, so however fast the user scrolls, more of that
 * scroll distance is "spent" while the card is legible face-on than while
 * it's swinging around the back.
 */
function easeDwellAtFront(t: number): number {
  return t + FRONT_DWELL * Math.sin(2 * Math.PI * t);
}

/**
 * Maps a card's slice of the overall scroll progress to a full orbit angle,
 * like a satellite ring around a globe: starts behind the jellyfish
 * (angle = PI), swings out to directly in front at the midpoint of its
 * window (angle = 2*PI, i.e. 0 mod 2*PI), then continues the revolution
 * back behind (angle = 3*PI) where it started -- one full loop per window,
 * dipping out of view on the far side each time, before the next card begins.
 */
function windowToAngle(t: number): number {
  return Math.PI + easeDwellAtFront(t) * Math.PI * 2;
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

  const localT = useTransform(progress, [start, end], [0, 1], { clamp: true });
  // `angle` drives depth (scale/z-index/rotateY) and stays phase-locked to the
  // dwell easing above (front-facing exactly at its slowest point, t=0.5).
  const angle = useTransform(localT, windowToAngle);
  // Screen X sweeps fully left-right with the orbit angle, offset so the
  // card enters from the bottom-right. Screen Y is deliberately NOT a full
  // circle: a circular Y sweep necessarily puts the entry point and the
  // front-facing "peak" moment on opposite sides (a full orbit's diameter
  // apart), which put the most visible moment at the top-left -- the exact
  // opposite of "enters from the bottom-right". Instead Y stays anchored in
  // the lower half of frame throughout, with only a gentle bob, so the whole
  // visible pass-by reads as coming from bottom-right and sweeping across.
  const screenAngle = useTransform(angle, (a) => a - Math.PI / 4);

  const rawX = useTransform(screenAngle, (a) => Math.sin(a) * RADIUS_X);
  const rawY = useTransform(angle, (a) => RADIUS_Y - Math.cos(a) * (RADIUS_Y * 0.35));
  const rawScale = useTransform(angle, (a) => 0.65 + 0.45 * ((Math.cos(a) + 1) / 2));
  // Full rotateY tied to the same orbit angle: the card turns to face along
  // its path like a satellite's solar panel, curving around the jellyfish.
  // Combined with backface-visibility: hidden below, it naturally disappears
  // -- rather than showing mirrored text -- the moment it swings past the
  // 90-degree mark into the "behind" half of the orbit.
  const rawRotateY = useTransform(angle, (a) => (a * 180) / Math.PI);
  const zIndex = useTransform(angle, (a) => (Math.cos(a) >= 0 ? 5 : -20));

  // Springs give the "on a spring" bounce/overshoot feel while remaining scroll-driven.
  // Softer stiffness/higher damping = more lag behind the raw scroll input, so
  // the orbit reads as smoothly following the user's scroll speed rather than
  // snapping to position on every wheel tick. rotateY gets a snappier spring
  // so it doesn't lag position enough to cause a stray mirrored-text flash.
  const xSpring = useSpring(rawX, { stiffness: 90, damping: 24 });
  const ySpring = useSpring(rawY, { stiffness: 90, damping: 24 });
  const scale = useSpring(rawScale, { stiffness: 90, damping: 24 });
  const rotateY = useSpring(rawRotateY, { stiffness: 160, damping: 28 });

  // Bake the card's own -50%/-50% self-centering directly into the same `x`/`y`
  // motion values that drive the orbit offset, instead of a separate Tailwind
  // translate utility class -- one less moving part to reason about (the
  // centering and the animated offset are the same calc() string).
  const x = useTransform(xSpring, (v) => `calc(-50% + ${v}px)`);
  const y = useTransform(ySpring, (v) => `calc(-50% + ${v}px)`);

  // Visible only within this card's own window; fades in/out at its edges so
  // it "vanishes" before the next card's orbit begins.
  const opacity = useTransform(localT, [0, 0.08, 0.92, 1], [0, 1, 1, 0]);

  return (
    <motion.div
      style={{
        x,
        y,
        scale,
        opacity,
        zIndex,
        rotateY,
        transformPerspective: 900,
        backfaceVisibility: "hidden",
      }}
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
      <div className="sticky top-0 flex h-screen items-center justify-center">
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
