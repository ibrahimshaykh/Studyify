"use client";

import { motion } from "framer-motion";
import { BorderBeam } from "@/components/magicui/border-beam";
import { revealContainer, revealItem } from "@/components/marketing/reveal-variants";
import { GlowCard } from "@/components/ui/glow-card";

export const FEATURES = [
  { title: "AI-grounded chat", body: "Ask questions over your own notes and get cited, sourced answers." },
  { title: "Instant summaries", body: "One-click summaries of long documents, exportable to PDF or CSV." },
  { title: "Adaptive quizzes", body: "MCQ and short-answer quizzes generated from what you've uploaded." },
  { title: "Study analytics", body: "Track your streak, activity, and get an AI study coach's take on your progress." },
];

function FeatureCard({ feature, index }: { feature: (typeof FEATURES)[number]; index: number }) {
  return (
    // Translucent (bg-card/70) so the colourful jellyfish galaxy stays visible
    // drifting behind the cards, tying the section to the hero rather than
    // sitting on an opaque slab. Idle float (staggered) echoes the swarm.
    <GlowCard className="bg-card/70 p-6 text-left backdrop-blur-sm" float floatDelay={index * 0.4}>
      <span aria-hidden="true" className="absolute inset-x-0 top-0 h-0.5 bg-accent-gradient opacity-70" />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_20%_0%,var(--color-accent-glow),transparent_55%)] opacity-50"
      />
      <h3 className="relative text-lg font-semibold">{feature.title}</h3>
      <p className="relative mt-2 text-sm text-muted-foreground">{feature.body}</p>
      <BorderBeam />
    </GlowCard>
  );
}

/**
 * The marketing page's feature section: four translucent cards laid out over
 * the fixed jellyfish-galaxy background, revealing with a staggered rise as
 * the section scrolls into view. Responsive — one column on phones, two from
 * the `sm` breakpoint up. Plain DOM (no in-canvas 3D card transforms), so the
 * text is always crisp and the scroll stays smooth on every device.
 */
export function FeatureGrid() {
  return (
    <section className="w-full py-24 sm:py-32">
      <motion.div
        className="grid grid-cols-1 gap-5 sm:grid-cols-2"
        initial="hidden"
        whileInView="visible"
        viewport={{ once: true, amount: 0.3 }}
        variants={revealContainer}
      >
        {FEATURES.map((feature, index) => (
          <motion.div key={feature.title} variants={revealItem}>
            <FeatureCard feature={feature} index={index} />
          </motion.div>
        ))}
      </motion.div>
    </section>
  );
}
