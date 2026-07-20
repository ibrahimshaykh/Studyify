"use client";

import { motion, useReducedMotion, useScroll, useTransform } from "framer-motion";
import { useRef } from "react";
import { BorderBeam } from "@/components/magicui/border-beam";
import { FEATURES } from "@/components/marketing/feature-grid";
import { revealContainer, revealItem } from "@/components/marketing/reveal-variants";
import { GlowCard } from "@/components/ui/glow-card";

const FLOAT_STAGGER_S = 0.4;
// How far the grid drifts vertically as the user scrolls it into and
// through view -- one CSS `transform: translateY` on one element, computed
// from a scroll fraction local to this section (useScroll with a target),
// not a per-frame 3D reposition. Deliberately the *cheap* kind of "scrolly
// effect": compositor-only, nothing like the removed orbit's per-frame
// Html-transform DOM writes across 4 separate elements.
const PARALLAX_DISTANCE_PX = 48;

function FeatureCard({ feature, index }: { feature: (typeof FEATURES)[number]; index: number }) {
  return (
    // bg-card/85, not the plain opaque bg-card GlowCard defaults to: the
    // whole point of this tier is that the jellyfish/swarm stays visible
    // behind everything, so the cards should read as translucent panels
    // over it (matching FeatureOrbitCard3D's own bg-card/95 in the capable
    // tier) rather than opaque tiles that fully hide it.
    <GlowCard
      className="bg-card/85 p-5 text-left"
      float
      floatDelay={index * FLOAT_STAGGER_S}
    >
      <span aria-hidden="true" className="absolute inset-x-0 top-0 h-0.5 bg-accent-gradient opacity-60" />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_20%_0%,var(--color-accent-glow),transparent_55%)] opacity-40"
      />
      <h3 className="relative font-semibold">{feature.title}</h3>
      <p className="relative mt-1 text-sm text-muted-foreground">{feature.body}</p>
      <BorderBeam />
    </GlowCard>
  );
}

/**
 * The low-power tier's feature section: a plain, static grid (2 columns at
 * the `sm` breakpoint and up, 1 below it so two cards never get cramped on
 * narrow phones) instead of the capable tier's scroll-driven 3D orbit -- the
 * orbit's per-frame Html-transform DOM writes were the actual dominant cost
 * behind the reported lag, not scroll-linked motion in general (see
 * docs/superpowers/specs/2026-07-20-low-power-static-hero-design.md). Three
 * deliberately cheap motion layers instead of one static grid: a one-time
 * whileInView stagger reveal (reusing FinalCta's exact variants), each
 * card's own idle `float` bob (GlowCard's built-in "jellyfish holding
 * position in still water" drift), and a subtle continuous parallax `y`
 * while the section is in the scroll range. Renders in normal document
 * flow -- no scroll-space spacer needed.
 */
export function LowPowerFeatureGrid() {
  const sectionRef = useRef<HTMLElement>(null);
  const prefersReducedMotion = useReducedMotion();
  const { scrollYProgress } = useScroll({
    target: sectionRef,
    offset: ["start end", "end start"],
  });
  const y = useTransform(scrollYProgress, [0, 1], [PARALLAX_DISTANCE_PX, -PARALLAX_DISTANCE_PX]);

  if (prefersReducedMotion) {
    return (
      <section ref={sectionRef} className="grid grid-cols-1 gap-4 py-16 sm:grid-cols-2">
        {FEATURES.map((feature, index) => (
          <FeatureCard key={feature.title} feature={feature} index={index} />
        ))}
      </section>
    );
  }

  return (
    <motion.section
      ref={sectionRef}
      style={{ y }}
      className="grid grid-cols-1 gap-4 py-16 sm:grid-cols-2"
      initial="hidden"
      whileInView="visible"
      viewport={{ once: true, amount: 0.4 }}
      variants={revealContainer}
    >
      {FEATURES.map((feature, index) => (
        <motion.div key={feature.title} variants={revealItem}>
          <FeatureCard feature={feature} index={index} />
        </motion.div>
      ))}
    </motion.section>
  );
}
