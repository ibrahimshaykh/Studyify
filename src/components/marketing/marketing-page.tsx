import { Spotlight } from "@/components/aceternity/spotlight";
import { AnimatedGradientText } from "@/components/magicui/animated-gradient-text";
import { ArchitectureReveal } from "@/components/marketing/architecture-reveal";
import { FeatureGrid } from "@/components/marketing/feature-grid";
import { MarketingNav } from "@/components/marketing/marketing-nav";
import { ScrollHeroScene } from "@/components/marketing/scroll-hero-scene";
import { SignUpButton } from "@/components/marketing/sign-up-button";

export default function MarketingPage() {
  return (
    <div className="relative min-h-screen overflow-hidden">
      <ScrollHeroScene />
      <Spotlight className="left-1/2 top-[-10rem] -translate-x-1/2" />
      <ArchitectureReveal>
        <MarketingNav />
      </ArchitectureReveal>
      <main className="mx-auto flex min-h-[220vh] max-w-4xl flex-col items-center px-6 pb-32 pt-24 text-center">
        <ArchitectureReveal className="flex flex-col items-center">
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
        </ArchitectureReveal>
        <FeatureGrid />
      </main>
    </div>
  );
}
