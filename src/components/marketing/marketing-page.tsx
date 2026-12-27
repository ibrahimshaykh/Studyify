"use client";

import { Spotlight } from "@/components/aceternity/spotlight";
import { AnimatedGradientText } from "@/components/magicui/animated-gradient-text";
import { ArchitectureReveal } from "@/components/marketing/architecture-reveal";
import { FeatureGrid } from "@/components/marketing/feature-grid";
import { FinalCta } from "@/components/marketing/final-cta";
import { MarketingNav } from "@/components/marketing/marketing-nav";
import { ScrollHeroScene } from "@/components/marketing/scroll-hero-scene";

export default function MarketingPage() {
  return (
    <div className="relative min-h-screen overflow-hidden">
      {/* Light-mode only: a fully coloured pastel sky (no plain white, which is
          harsh on the eyes) -- rose, lavender, sky and peach blooms over a
          soft lilac-to-blush base. */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 -z-20 dark:hidden"
        style={{
          background:
            "radial-gradient(55% 50% at 12% 8%, #fecdd3 0%, transparent 70%), radial-gradient(50% 45% at 88% 14%, #ddd6fe 0%, transparent 70%), radial-gradient(55% 50% at 86% 88%, #bae6fd 0%, transparent 70%), radial-gradient(50% 45% at 10% 90%, #fed7aa 0%, transparent 70%), radial-gradient(40% 35% at 50% 100%, #fbcfe8 0%, transparent 70%), linear-gradient(160deg, #fdf2f8 0%, #f5f3ff 45%, #eff6ff 75%, #fff7ed 100%)",
        }}
      />
      <ScrollHeroScene />
      <Spotlight className="left-1/2 top-[-10rem] -translate-x-1/2" />
      <MarketingNav />
      <main className="mx-auto flex max-w-4xl flex-col items-center px-6 text-center">
        {/* Hero: the copy block is centred in the first screen, and the glow is
            centred on the copy block itself (absolute, translate-centred within
            the copy wrapper) -- so the headline sits exactly in the middle of
            the glow, both axes. */}
        <div className="relative flex min-h-screen w-full flex-col items-center justify-center">
          {/* This wrapper contains ONLY the headline, so flex-centring puts the
              headline itself at the exact viewport centre -- which is also
              where the 3D galaxy's core sits. The subheading is positioned
              absolutely below it (top-full) so it adds no height here and
              therefore can't drag the headline off centre. */}
          <div className="relative flex flex-col items-center">
            {/* The one main warm "galaxy core" glow, centred on the headline
                (both axes). Two theme-specific versions: a stronger, more
                saturated gradient in light mode (a soft accent tint reads far
                weaker over a light page than a dark one), and the softer one in
                dark. It's the dominant glow (the 3D scene's bloom/environment
                are dialled down to neutral). */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute left-1/2 top-1/2 h-[80vh] w-[80vh] max-w-[120vw] -translate-x-1/2 -translate-y-1/2 rounded-full opacity-100 blur-2xl dark:hidden"
              style={{
                background:
                  "radial-gradient(closest-side, color-mix(in oklch, var(--color-accent-from) 62%, transparent), color-mix(in oklch, var(--color-accent-to) 42%, transparent) 38%, color-mix(in oklch, #a855f7 24%, transparent) 62%, transparent 80%)",
              }}
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute left-1/2 top-1/2 hidden h-[80vh] w-[80vh] max-w-[120vw] -translate-x-1/2 -translate-y-1/2 rounded-full opacity-90 blur-2xl dark:block"
              style={{
                background:
                  "radial-gradient(closest-side, color-mix(in oklch, var(--color-accent-to) 50%, transparent), color-mix(in oklch, var(--color-accent-from) 28%, transparent) 45%, transparent 72%)",
              }}
            />
            {/* A small, soft readability scrim hugging just the copy -- light
                and tight enough that it doesn't darken the middle of the warm
                glow (which would push the glow's bright area off the text), but
                still lifts contrast right behind the words. */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -inset-x-6 -inset-y-3 -z-10 rounded-[2rem] bg-[radial-gradient(closest-side,color-mix(in_oklch,var(--color-background)_55%,transparent),transparent_80%)] blur-xl"
            />
            <ArchitectureReveal>
              <h1 className="text-4xl font-bold tracking-tight sm:text-6xl">
                Study smarter with{" "}
                <AnimatedGradientText>your own notes, powered by AI</AnimatedGradientText>
              </h1>
            </ArchitectureReveal>
            <ArchitectureReveal className="absolute left-1/2 top-full mt-6 w-screen max-w-2xl -translate-x-1/2 px-6">
              <p className="text-base text-muted-foreground sm:text-lg">
                Studify turns the notes you already have into grounded answers, summaries, and quizzes —
                so you spend your time studying, not organizing.
              </p>
            </ArchitectureReveal>
          </div>
        </div>
        <FeatureGrid />
        {/* Closing beat: the CTA is perfectly centred in its own full screen,
            with its own warm glow directly behind it. By this point the galaxy
            has faded toward black (see scrollProgressToGalaxyOpacity), so it
            lands alone on a clean stage. */}
        <div className="relative flex min-h-screen w-full items-center justify-center">
          {/* CTA glow, theme-aware like the hero's: stronger in light mode. */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute left-1/2 top-1/2 h-[70vh] w-[70vh] max-w-[110vw] -translate-x-1/2 -translate-y-1/2 rounded-full opacity-100 blur-2xl dark:hidden"
            style={{
              background:
                "radial-gradient(closest-side, color-mix(in oklch, var(--color-accent-from) 62%, transparent), color-mix(in oklch, var(--color-accent-to) 42%, transparent) 38%, color-mix(in oklch, #a855f7 24%, transparent) 62%, transparent 80%)",
            }}
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute left-1/2 top-1/2 hidden h-[70vh] w-[70vh] max-w-[110vw] -translate-x-1/2 -translate-y-1/2 rounded-full opacity-80 blur-2xl dark:block"
            style={{
              background:
                "radial-gradient(closest-side, color-mix(in oklch, var(--color-accent-to) 45%, transparent), color-mix(in oklch, var(--color-accent-from) 25%, transparent) 45%, transparent 72%)",
            }}
          />
          <FinalCta />
        </div>
      </main>
    </div>
  );
}
