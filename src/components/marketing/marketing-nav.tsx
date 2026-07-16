import Link from "next/link";
import { ThemeToggle } from "@/components/theme-toggle";
import { AnimatedGradientText } from "@/components/magicui/animated-gradient-text";

export function MarketingNav() {
  return (
    <header className="mx-auto flex w-full max-w-6xl items-center justify-between px-6 py-6">
      <Link href="/" className="text-lg font-semibold">
        <AnimatedGradientText>Studify</AnimatedGradientText>
      </Link>
      <nav className="flex items-center gap-4">
        <ThemeToggle />
        <Link href="/sign-in" className="text-sm font-medium hover:underline">
          Log in
        </Link>
        <Link
          href="/sign-up"
          className="rounded-full border px-4 py-2 text-sm font-medium hover:bg-accent"
        >
          Sign up
        </Link>
      </nav>
    </header>
  );
}
