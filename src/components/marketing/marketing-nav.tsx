import Link from "next/link";
import { ThemeToggle } from "@/components/theme-toggle";
import { AnimatedGradientText } from "@/components/magicui/animated-gradient-text";

export function MarketingNav() {
  return (
    <header className="mx-auto flex w-full max-w-6xl items-center justify-between px-6 py-8">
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
    </header>
  );
}
