"use client";

import { motion, useReducedMotion } from "framer-motion";
import type { Variants } from "framer-motion";
import { Spotlight } from "@/components/aceternity/spotlight";
import { AnimatedGradientText } from "@/components/magicui/animated-gradient-text";
import { SignUpButton } from "@/components/marketing/sign-up-button";

const container: Variants = {
  hidden: {},
  visible: { transition: { staggerChildren: 0.18, delayChildren: 0.1 } },
};

const item: Variants = {
  hidden: { opacity: 0, y: 48, scale: 0.94, filter: "blur(8px)" },
  visible: {
    opacity: 1,
    y: 0,
    scale: 1,
    filter: "blur(0px)",
    transition: { type: "spring", stiffness: 110, damping: 18 },
  },
};

/**
 * The closing beat of the landing page's scroll story: after the last
 * feature card finishes its orbit, this section rises into view piece by
 * piece (headline, subhead, then the CTA button — each with a springy
 * lift + blur dissolve) over a soft accent halo. Plays once, the first
 * time it's scrolled into view.
 */
export function FinalCta() {
  const prefersReducedMotion = useReducedMotion();

  const headline = (
    <>
      Ready to <AnimatedGradientText>study smarter?</AnimatedGradientText>
    </>
  );
  const subhead =
    "Everything you just saw — grounded chat, summaries, quizzes, analytics — working on your own notes in minutes.";

  // Same trick as the hero copy: a soft page-background radial scrim keeps
  // the closing text readable over passing swarm bursts, in both themes,
  // without drawing a visible box.
  const scrim = (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute -inset-x-20 -inset-y-12 -z-10 rounded-full bg-[radial-gradient(closest-side,color-mix(in_oklch,var(--color-background)_85%,transparent),transparent_75%)] blur-2xl"
    />
  );

  if (prefersReducedMotion) {
    return (
      <section className="relative flex flex-col items-center gap-6 pb-24 text-center">
        {scrim}
        <Spotlight className="left-1/2 top-1/2 h-160 w-160 -translate-x-1/2 -translate-y-1/2 opacity-30" />
        <h2 className="text-4xl font-bold tracking-tight sm:text-5xl">{headline}</h2>
        <p className="max-w-xl text-lg text-muted-foreground">{subhead}</p>
        <SignUpButton />
      </section>
    );
  }

  return (
    <motion.section
      className="relative flex flex-col items-center gap-6 pb-24 text-center"
      initial="hidden"
      whileInView="visible"
      viewport={{ once: true, amount: 0.4 }}
      variants={container}
    >
      {scrim}
      <Spotlight className="left-1/2 top-1/2 h-160 w-160 -translate-x-1/2 -translate-y-1/2 opacity-30" />
      <motion.h2 variants={item} className="text-4xl font-bold tracking-tight sm:text-5xl">
        {headline}
      </motion.h2>
      <motion.p variants={item} className="max-w-xl text-lg text-muted-foreground">
        {subhead}
      </motion.p>
      <motion.div variants={item}>
        <SignUpButton />
      </motion.div>
    </motion.section>
  );
}
