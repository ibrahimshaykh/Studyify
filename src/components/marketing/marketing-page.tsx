import { motion } from "framer-motion";
import { Spotlight } from "@/components/aceternity/spotlight";
import { AnimatedGradientText } from "@/components/magicui/animated-gradient-text";
import { MarketingNav } from "@/components/marketing/marketing-nav";
import { ScrollHeroScene } from "@/components/marketing/scroll-hero-scene";
import { SignUpButton } from "@/components/marketing/sign-up-button";

const FEATURES = [
  { title: "AI-grounded chat", body: "Ask questions over your own notes and get cited, sourced answers." },
  { title: "Instant summaries", body: "One-click summaries of long documents, exportable to PDF or CSV." },
  { title: "Adaptive quizzes", body: "MCQ and short-answer quizzes generated from what you've uploaded." },
  { title: "Study analytics", body: "Track your streak, activity, and get an AI study coach's take on your progress." },
];

export default function MarketingPage() {
  return (
    <div className="relative min-h-screen overflow-hidden">
      <ScrollHeroScene />
      <Spotlight className="left-1/2 top-[-10rem] -translate-x-1/2" />
      <MarketingNav />
      <main className="mx-auto flex min-h-[220vh] max-w-4xl flex-col items-center px-6 pb-32 pt-24 text-center">
        <h1 className="text-5xl font-bold tracking-tight sm:text-6xl">
          Study smarter with{" "}
          <AnimatedGradientText>your own notes, powered by AI</AnimatedGradientText>
        </h1>
        <p className="mt-6 max-w-2xl text-lg text-muted-foreground">
          Studify turns the notes you already have into grounded answers, summaries, and quizzes —
          so you spend your time studying, not organizing.
        </p>
        <div className="mt-10">
          <SignUpButton />
        </div>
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
      </main>
    </div>
  );
}
