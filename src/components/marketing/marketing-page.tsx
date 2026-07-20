"use client";

import { useState } from "react";
import { Spotlight } from "@/components/aceternity/spotlight";
import { AnimatedGradientText } from "@/components/magicui/animated-gradient-text";
import { ArchitectureReveal } from "@/components/marketing/architecture-reveal";
import { FeatureGrid } from "@/components/marketing/feature-grid";
import { FinalCta } from "@/components/marketing/final-cta";
import { LowPowerFeatureGrid } from "@/components/marketing/low-power-feature-grid";
import { LowPowerHeroScene } from "@/components/marketing/low-power-hero-scene";
import { MarketingNav } from "@/components/marketing/marketing-nav";
import { ScrollHeroScene } from "@/components/marketing/scroll-hero-scene";
import { useIsLowPowerDevice } from "@/components/marketing/use-low-power-device";

export default function MarketingPage() {
  const staticLowPower = useIsLowPowerDevice();
  // Set once, from the capable scene's runtime PerformanceMonitor -- a
  // laptop that looks capable on paper (wide viewport, plenty of cores) but
  // measures as genuinely struggling gets swapped to the same static tier
  // as phones. One-way on purpose: swapping back mid-scroll would be its
  // own visible disruption, worse than staying simplified for the rest of
  // the session once a device has shown it can't keep up.
  const [forcedLowPower, setForcedLowPower] = useState(false);
  const useStaticTier = staticLowPower || forcedLowPower;

  return (
    <div className="relative min-h-screen overflow-hidden">
      {useStaticTier ? (
        <LowPowerHeroScene />
      ) : (
        <ScrollHeroScene onPerfDecline={() => setForcedLowPower(true)} />
      )}
      <Spotlight className="left-1/2 top-[-10rem] -translate-x-1/2" />
      <MarketingNav />
      <main
        className={
          useStaticTier
            ? "mx-auto flex max-w-4xl flex-col items-center px-6 pb-32 pt-4 text-center"
            : "mx-auto flex min-h-[220vh] max-w-4xl flex-col items-center px-6 pb-32 pt-4 text-center"
        }
      >
        <div className="relative flex flex-col items-center">
          {/* Soft page-background scrim so the hero copy stays readable
              over whatever the 3D scene puts behind it, in both themes,
              without drawing a visible box. */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -inset-x-24 -inset-y-16 -z-10 rounded-full bg-[radial-gradient(closest-side,color-mix(in_oklch,var(--color-background)_82%,transparent),transparent_75%)] blur-2xl"
          />
          <ArchitectureReveal>
            <h1 className="text-5xl font-bold tracking-tight sm:text-6xl">
              Study smarter with{" "}
              <AnimatedGradientText>your own notes, powered by AI</AnimatedGradientText>
            </h1>
          </ArchitectureReveal>
          <ArchitectureReveal className="mt-6">
            <p className="max-w-2xl text-lg text-muted-foreground">
              Studify turns the notes you already have into grounded answers, summaries, and quizzes —
              so you spend your time studying, not organizing.
            </p>
          </ArchitectureReveal>
        </div>
        {useStaticTier ? <LowPowerFeatureGrid /> : <FeatureGrid />}
        <FinalCta />
      </main>
    </div>
  );
}
