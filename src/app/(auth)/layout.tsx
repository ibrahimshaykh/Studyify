import Link from "next/link";
import { Spotlight } from "@/components/aceternity/spotlight";
import { AnimatedGradientText } from "@/components/magicui/animated-gradient-text";
import { AuthBackdrop } from "@/components/auth/auth-backdrop";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden px-4">
      {/* The landing page's jellyfish river, swimming behind the auth card
          (WebGL, skipped under prefers-reduced-motion — the Spotlight below
          carries the static glow in that case). */}
      <AuthBackdrop />
      <Spotlight className="left-1/2 top-[-15rem] h-280 w-280 -translate-x-1/2 opacity-40 dark:opacity-50" />
      <Link href="/" className="absolute left-6 top-6 text-xl font-semibold">
        <AnimatedGradientText>Studify</AnimatedGradientText>
      </Link>
      {children}
    </div>
  );
}
