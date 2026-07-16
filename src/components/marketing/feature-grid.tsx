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

const RADIUS_X = 260;
const RADIUS_Y = 60;

/**
 * Maps a card's slice of the overall scroll progress to a full orbit angle:
 * starts behind the blob (angle = PI), swings out to directly in front at the
 * midpoint of its window (angle = 2*PI, i.e. 0 mod 2*PI), then continues the
 * revolution back behind the blob (angle = 3*PI) where it started, so the
 * card visibly circles the blob once per window before the next card begins.
 */
function windowToAngle(t: number): number {
  return Math.PI + t * Math.PI * 2;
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
  const angle = useTransform(localT, windowToAngle);

  const rawX = useTransform(angle, (a) => Math.sin(a) * RADIUS_X);
  const rawY = useTransform(angle, (a) => -Math.cos(a) * RADIUS_Y);
  const rawScale = useTransform(angle, (a) => 0.6 + 0.45 * ((Math.cos(a) + 1) / 2));
  const zIndex = useTransform(angle, (a) => (Math.cos(a) >= 0 ? 5 : -20));

  // Springs give the "on a spring" bounce/overshoot feel while remaining scroll-driven.
  const x = useSpring(rawX, { stiffness: 220, damping: 22 });
  const y = useSpring(rawY, { stiffness: 220, damping: 22 });
  const scale = useSpring(rawScale, { stiffness: 220, damping: 22 });

  // Visible only within this card's own window; fades in/out at its edges so
  // it "vanishes" before the next card's orbit begins.
  const opacity = useTransform(localT, [0, 0.08, 0.92, 1], [0, 1, 1, 0]);

  return (
    <motion.div
      style={{ x, y, scale, opacity, zIndex }}
      className="absolute left-1/2 top-1/2 w-64 -translate-x-1/2 -translate-y-1/2 rounded-[2.5rem] border bg-card p-7 text-left shadow-lg [background-image:radial-gradient(circle_at_30%_25%,color-mix(in_oklch,var(--card),white_8%),var(--card)_65%)]"
    >
      <BorderBeam />
      <h2 className="font-semibold">{feature.title}</h2>
      <p className="mt-2 text-sm text-muted-foreground">{feature.body}</p>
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
    <div ref={wrapperRef} className="relative mt-24 w-full" style={{ height: `${FEATURES.length * 100}vh` }}>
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
