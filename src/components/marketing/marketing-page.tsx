import { Spotlight } from "@/components/aceternity/spotlight";
import { AnimatedGradientText } from "@/components/magicui/animated-gradient-text";
import { ShimmerButton } from "@/components/magicui/shimmer-button";
import { MarketingNav } from "@/components/marketing/marketing-nav";
import Link from "next/link";

const FEATURES = [
  { title: "AI-grounded chat", body: "Ask questions over your own notes and get cited, sourced answers." },
  { title: "Instant summaries", body: "One-click summaries of long documents, exportable to PDF or CSV." },
  { title: "Adaptive quizzes", body: "MCQ and short-answer quizzes generated from what you've uploaded." },
  { title: "Study analytics", body: "Track your streak, activity, and get an AI study coach's take on your progress." },
];

export default function MarketingPage() {
  return (
    <div className="relative min-h-screen overflow-hidden">
      <Spotlight className="left-1/2 top-[-10rem] -translate-x-1/2" />
      <MarketingNav />
      <main className="mx-auto flex max-w-4xl flex-col items-center px-6 pb-32 pt-24 text-center">
        <h1 className="text-5xl font-bold tracking-tight sm:text-6xl">
          Study smarter with{" "}
          <AnimatedGradientText>your own notes, powered by AI</AnimatedGradientText>
        </h1>
        <p className="mt-6 max-w-2xl text-lg text-muted-foreground">
          Studify turns the notes you already have into grounded answers, summaries, and quizzes —
          so you spend your time studying, not organizing.
        </p>
        <Link href="/sign-up" className="mt-10">
          <ShimmerButton>Get started for free</ShimmerButton>
        </Link>
        <div className="mt-24 grid w-full grid-cols-1 gap-6 sm:grid-cols-2">
          {FEATURES.map((feature) => (
            <div
              key={feature.title}
              className="rounded-2xl border bg-card p-6 text-left shadow-sm"
            >
              <h2 className="font-semibold">{feature.title}</h2>
              <p className="mt-2 text-sm text-muted-foreground">{feature.body}</p>
            </div>
          ))}
        </div>
      </main>
    </div>
  );
}
