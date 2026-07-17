"use client";

import { UserButton, useUser } from "@clerk/nextjs";

/**
 * UserButton renders nothing until Clerk hydrates and fetches the session, so
 * the corner would sit empty and then "pop" a beat after the rest of the app
 * paints. useUser()'s isLoaded flips synchronously once Clerk's client-side
 * state is ready (unlike ClerkLoading/ClerkLoaded, which stayed stuck on
 * their initial state in this Clerk version), so a same-sized skeleton holds
 * the spot until then and the swap is seamless with no layout shift.
 */
export function AccountMenu() {
  const { isLoaded } = useUser();

  if (!isLoaded) {
    return (
      <div
        aria-hidden
        className="h-7 w-7 shrink-0 animate-pulse rounded-full bg-muted/60 ring-1 ring-border/60"
      />
    );
  }

  return (
    <UserButton
      userProfileProps={{
        appearance: {
          elements: {
            // The "hidden" Tailwind class doesn't exist in Clerk's rendered
            // DOM (no matching stylesheet rule reaches it), so this uses an
            // inline style object instead.
            profileSection__phoneNumbers: { display: "none" },
          },
        },
      }}
    />
  );
}
