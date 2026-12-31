import { AccountMenu } from "@/components/layout/account-menu";
import { Spotlight } from "@/components/aceternity/spotlight";
import { AbyssBackdrop } from "@/components/layout/abyss-backdrop";
import { LightSky } from "@/components/layout/light-sky";
import { MobileTabBar } from "@/components/layout/mobile-tab-bar";
import { PageEnter } from "@/components/layout/page-enter";
import { Sidebar } from "@/components/layout/sidebar";
import { ThemeToggle } from "@/components/theme-toggle";

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // No backdrop-filter on the shell: a full-viewport backdrop-blur gets
  // recomputed whenever anything beneath it changes, and with a live canvas
  // backdrop that meant constant full-screen blur passes. The translucent
  // tint alone keeps the light-mode glassy look.
  //
  // `isolate` pins the stacking order: the -z-10 fixed layers below paint
  // ABOVE this div's own background but below all content, in both themes --
  // without it that ordering is left to default painting rules and the
  // backdrop can vanish behind the opaque dark background.
  return (
    <div className="relative isolate flex min-h-screen bg-background">
      {/* Light mode: the landing page's coloured pastel sky instead of white.
          First of the -z-10 layers, so the aurora and abyss paint above it. */}
      <LightSky className="-z-10" />
      {/* Ambient aurora: low-opacity accent glows anchoring three corners,
          sharing the landing page's color DNA with zero motion cost -- pure
          CSS, fixed, behind everything. The bottom-left glow keeps the
          space under short pages from reading as a dead black void. */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
        <Spotlight className="-left-80 -top-96 opacity-20 dark:opacity-15" />
        <Spotlight className="-bottom-96 -right-80 opacity-25 dark:opacity-15" />
        <Spotlight className="-bottom-96 -left-80 opacity-20 dark:opacity-12" />
      </div>
      {/* Deep-ocean ambience: pulsing blurred jellyfish silhouette +
          plankton canvas, painted above the aurora, still behind content. */}
      <AbyssBackdrop />
      <Sidebar />
      {/* min-w-0 lets this column shrink to the space beside the rail on
          narrow screens instead of pushing the page wider than the
          viewport (flex items default to min-width: auto). */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Mostly-transparent glass: enough tint + blur that content stays
            readable scrolling underneath, but low enough opacity that the
            warm abyss backdrop shows through -- an opaque bg-background
            here read as a dead black strip against the themed page. */}
        <header className="sticky top-0 z-10 flex items-center justify-end gap-3 border-b border-border/40 bg-background/30 p-4 backdrop-blur-md">
          <ThemeToggle />
          <AccountMenu />
        </header>
        {/* Below md the bottom tab bar overlays the page: pad past it (4rem bar + safe area). */}
        <main className="flex-1 px-4 pt-4 pb-[calc(5rem+env(safe-area-inset-bottom))] sm:px-6 sm:pt-6 md:pb-6">
          <div className="mx-auto w-full max-w-6xl">
            <PageEnter>{children}</PageEnter>
          </div>
        </main>
      </div>
      <MobileTabBar />
    </div>
  );
}
