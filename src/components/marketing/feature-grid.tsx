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
  // Two rows of two. Each row is its own screenful-tall band that reveals
  // (staggered rise) as it scrolls into view -- so the first pair appears,
  // then the next pair as you keep scrolling, an even-paced scroll story
  // rather than all four landing at once.
  const rows = [FEATURES.slice(0, 2), FEATURES.slice(2, 4)];

  return (
    // Pulled up (-mt) so the cards sit closer to the hero instead of far below
    // it; each row is a modest band that reveals as it scrolls in.
    <section className="-mt-[14vh] w-full">
      {rows.map((rowFeatures, rowIndex) => (
        <motion.div
          key={rowIndex}
          className="flex min-h-[42vh] w-full items-center"
          initial="hidden"
          whileInView="visible"
          viewport={{ once: false, amount: 0.5 }}
          variants={revealContainer}
        >
          {/* Wider horizontal gap (gap-x-16) so the two cards sit further
              apart; vertical gap stays tighter for the mobile 1-column stack. */}
          <div className="grid w-full grid-cols-1 gap-y-8 sm:grid-cols-2 sm:gap-x-16">
            {rowFeatures.map((feature, index) => (
              <motion.div key={feature.title} variants={revealItem}>
                <FeatureCard feature={feature} index={rowIndex * 2 + index} />
              </motion.div>
            ))}
          </div>
        </motion.div>
      ))}
    </section>
  );
}
