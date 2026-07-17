import { UserButton } from "@clerk/nextjs";
import { Spotlight } from "@/components/aceternity/spotlight";
import { AbyssBackdrop } from "@/components/layout/abyss-backdrop";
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
  return (
    <div className="relative flex min-h-screen bg-background/70 dark:bg-background">
      {/* Ambient aurora: two low-opacity accent glows anchoring opposite
          corners, sharing the landing page's color DNA with zero motion
          cost -- pure CSS, fixed, behind everything. */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
        <Spotlight className="-left-80 -top-96 opacity-10 dark:opacity-15" />
        <Spotlight className="-bottom-96 -right-80 opacity-10 dark:opacity-15" />
      </div>
      {/* Deep-ocean ambience: pulsing blurred jellyfish silhouette +
          plankton canvas, painted above the aurora, still behind content. */}
      <AbyssBackdrop />
      <Sidebar />
      <div className="flex flex-1 flex-col">
        <header className="sticky top-0 z-10 flex items-center justify-end gap-3 border-b border-border/60 bg-background/80 p-4 backdrop-blur-sm">
          <ThemeToggle />
          {/* Phone sign-in isn't part of this app, so the profile's phone
              section is hidden. To remove it fully (not just visually),
              disable "Phone number" under Clerk Dashboard -> User &
              Authentication -> Contact information. */}
          <UserButton
            userProfileProps={{
              appearance: {
                elements: {
                  profileSection__phoneNumbers: "hidden",
                },
              },
            }}
          />
        </header>
        <main className="flex-1 p-6">
          <div className="mx-auto w-full max-w-6xl">
            <PageEnter>{children}</PageEnter>
          </div>
        </main>
      </div>
    </div>
  );
}
