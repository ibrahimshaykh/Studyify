import Link from "next/link";
import { ThemeToggle } from "@/components/theme-toggle";
import { AnimatedGradientText } from "@/components/magicui/animated-gradient-text";

export function MarketingNav() {
  return (
    // Overlay (absolute) rather than in normal flow: a flow header would eat
    // ~110px at the top and shove the hero down, so the headline no longer
    // centres on the viewport (and thus on the galaxy core / its glow). As an
    // overlay it sits over the empty top of the galaxy and consumes no layout
    // height, letting the min-h-screen hero fill the true viewport.
    <header className="absolute inset-x-0 top-0 z-20">
      <div className="mx-auto flex w-full max-w-6xl items-center justify-between px-6 py-8">
        <Link href="/" className="text-2xl font-semibold">
          <AnimatedGradientText>Studify</AnimatedGradientText>
        </Link>
        <nav className="flex items-center gap-5">
          <ThemeToggle className="h-11 w-11 [&_svg]:h-6 [&_svg]:w-6" />
          <Link href="/sign-in" className="text-base font-medium hover:underline">
            Log in
          </Link>
          <Link
            href="/sign-up"
            className="rounded-full border px-6 py-2.5 text-base font-medium hover:bg-accent"
          >
            Sign up
          </Link>
        </nav>
      </div>
    </header>
  );
}
