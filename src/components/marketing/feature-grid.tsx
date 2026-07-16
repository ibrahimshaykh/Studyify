"use client";

import { motion } from "framer-motion";

const FEATURES = [
  { title: "AI-grounded chat", body: "Ask questions over your own notes and get cited, sourced answers." },
  { title: "Instant summaries", body: "One-click summaries of long documents, exportable to PDF or CSV." },
  { title: "Adaptive quizzes", body: "MCQ and short-answer quizzes generated from what you've uploaded." },
  { title: "Study analytics", body: "Track your streak, activity, and get an AI study coach's take on your progress." },
];

export function FeatureGrid() {
  return (
    <div className="mt-24 grid w-full grid-cols-1 gap-6 sm:grid-cols-2">
      {FEATURES.map((feature, index) => (
        <motion.div
          key={feature.title}
          initial={{ opacity: 0, y: 60, scale: 0.85 }}
          whileInView={{ opacity: 1, y: 0, scale: 1 }}
          viewport={{ once: true, amount: 0.4 }}
          transition={{ type: "spring", stiffness: 260, damping: 20, delay: index * 0.12 }}
          className="rounded-2xl border bg-card p-6 text-left shadow-sm"
        >
          <h2 className="font-semibold">{feature.title}</h2>
          <p className="mt-2 text-sm text-muted-foreground">{feature.body}</p>
        </motion.div>
      ))}
    </div>
  );
}
