"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  FileText,
  MessageSquare,
  Sparkles,
  BrainCircuit,
  BarChart3,
  ArrowRight,
} from "lucide-react";
import { AnimatedGradientText } from "@/components/magicui/animated-gradient-text";
import { BorderBeam } from "@/components/magicui/border-beam";
import { GlowCard } from "@/components/ui/glow-card";
import { StatTile } from "@/components/analytics/stat-tile";
import { readCache, writeCache } from "@/lib/client-cache";

const SECTIONS = [
  {
    href: "/notes",
    label: "Notes",
    icon: FileText,
    blurb: "Upload PDFs, slides, Word docs, images, text, CSVs or web pages — Studify extracts and indexes the text.",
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

const ICON_BY_KIND = {
  note: FileText,
  chat: MessageSquare,
  summary: Sparkles,
  quiz: BrainCircuit,
} as const;

const LABEL_BY_KIND = {
  note: "Continue with your note",
  chat: "Continue chatting about",
  summary: "Continue summarizing",
  quiz: "Continue your quiz on",
} as const;

type DashboardSummary = {
  mostRecent: { kind: "note" | "chat" | "summary" | "quiz"; title: string; href: string } | null;
  streak: { current: number; longest: number };
};

// Staggering the idle float keeps the grid from bobbing in lockstep -- each
// card drifts on its own beat, like a bloom of jellyfish holding position.
const FLOAT_STAGGER_S = 0.7;

export default function DashboardPage() {
  // Seeded from the session cache so revisits paint the Continue card and
  // streak instantly, then refresh in the background.
  const [summary, setSummary] = useState<DashboardSummary | null>(
    () => readCache<DashboardSummary>("api:/api/dashboard/summary") ?? null
  );

  useEffect(() => {
    fetch("/api/dashboard/summary")
      .then((res) => res.json())
      .then((body) => setSummary(writeCache("api:/api/dashboard/summary", body)))
      .catch(() => {});
  }, []);

  const ContinueIcon = summary?.mostRecent ? ICON_BY_KIND[summary.mostRecent.kind] : null;

  return (
    <div>
      <h1 className="text-3xl font-bold tracking-tight">
        Welcome back to <AnimatedGradientText>Studify</AnimatedGradientText>
      </h1>
      <p className="mt-2 text-muted-foreground">
        Pick up where you left off — everything runs on your own notes.
      </p>

      {summary?.mostRecent && ContinueIcon && (
        <Link href={summary.mostRecent.href} className="group mt-6 block">
          <GlowCard className="flex items-center justify-between gap-4 p-5">
            <div className="flex items-center gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-accent-gradient text-white">
                <ContinueIcon aria-hidden="true" className="h-5 w-5" />
              </span>
              <div>
                <p className="text-xs text-muted-foreground">{LABEL_BY_KIND[summary.mostRecent.kind]}</p>
                <p className="font-semibold">{summary.mostRecent.title}</p>
              </div>
            </div>
            <ArrowRight
              aria-hidden="true"
              className="h-5 w-5 shrink-0 text-muted-foreground transition-transform duration-200 group-hover:translate-x-1"
            />
            <BorderBeam />
          </GlowCard>
        </Link>
      )}

      {summary && (
        <div className="mt-4 grid grid-cols-2 gap-3">
          <StatTile label="Current streak" value={summary.streak.current} />
          <StatTile label="Longest streak" value={summary.streak.longest} />
        </div>
      )}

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
