import Link from "next/link";
import {
  FileText,
  MessageSquare,
  Sparkles,
  BrainCircuit,
  BarChart3,
} from "lucide-react";
import { AnimatedGradientText } from "@/components/magicui/animated-gradient-text";
import { BorderBeam } from "@/components/magicui/border-beam";
import { GlowCard } from "@/components/ui/glow-card";

const SECTIONS = [
  {
    href: "/notes",
    label: "Notes",
    icon: FileText,
    blurb: "Upload PDFs, images, or zips — Studify extracts and indexes the text.",
  },
  {
    href: "/chat",
    label: "Chat",
    icon: MessageSquare,
    blurb: "Ask questions over your own notes and get cited, grounded answers.",
  },
  {
    href: "/summaries",
    label: "Summaries",
    icon: Sparkles,
    blurb: "One-click summaries of long documents, exportable to PDF or CSV.",
  },
  {
    href: "/quizzes",
    label: "Quizzes",
    icon: BrainCircuit,
    blurb: "MCQ and short-answer quizzes generated from what you've uploaded.",
  },
  {
    href: "/analytics",
    label: "Analytics",
    icon: BarChart3,
    blurb: "Track your streak and activity, with an AI coach's take on progress.",
  },
];

// Staggering the idle float keeps the grid from bobbing in lockstep -- each
// card drifts on its own beat, like a bloom of jellyfish holding position.
const FLOAT_STAGGER_S = 0.7;

export default function DashboardPage() {
  return (
    <div>
      <h1 className="text-3xl font-bold tracking-tight">
        Welcome back to <AnimatedGradientText>Studify</AnimatedGradientText>
      </h1>
      <p className="mt-2 text-muted-foreground">
        Pick up where you left off — everything runs on your own notes.
      </p>
      <div className="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {SECTIONS.map(({ href, label, icon: Icon, blurb }, index) => (
          <Link key={href} href={href} className="group">
            {/* GlowCard carries the jellyfish physics: cursor-tracked border
                glow, squishy tilt toward the pointer, ripple on click, and a
                slow staggered idle float. */}
            <GlowCard className="p-5" float floatDelay={index * FLOAT_STAGGER_S}>
              <span
                aria-hidden="true"
                className="absolute inset-x-0 top-0 h-0.5 bg-accent-gradient opacity-0 transition-opacity duration-200 group-hover:opacity-100"
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_20%_0%,var(--color-accent-glow),transparent_55%)] opacity-0 transition-opacity duration-300 group-hover:opacity-40"
              />
              <Icon className="relative h-6 w-6 text-muted-foreground transition-all duration-200 group-hover:scale-110 group-hover:text-foreground" />
              <h2 className="relative mt-3 font-semibold">{label}</h2>
              <p className="relative mt-1 text-sm text-muted-foreground">{blurb}</p>
              {/* Beam colors come from --color-accent-from/-to, which flip
                  with the theme -- never hardcoded RGB. */}
              <BorderBeam />
            </GlowCard>
          </Link>
        ))}
      </div>
    </div>
  );
}
