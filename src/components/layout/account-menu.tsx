"use client";

import { UserButton, useUser } from "@clerk/nextjs";
import { useTheme } from "next-themes";

/**
 * Clerk's appearance `variables` need literal colors (it derives hover/shade
 * tints from them, so CSS var() strings can't be used). These mirror the
 * app's theme tokens in globals.css — update both together.
 */
const CLERK_VARIABLES = {
  // Backgrounds carry a slight warm cast: neutral greys float over the warm
  // abyss backdrop and read as belonging to a different app.
  dark: {
    colorPrimary: "#f472b6",
    colorBackground: "#221b18",
    colorText: "#fafafa",
    colorTextSecondary: "#aca39e",
    colorInputBackground: "#2c2420",
    colorInputText: "#fafafa",
    colorNeutral: "#fafafa",
    borderRadius: "0.75rem",
  },
  light: {
    colorPrimary: "#ec4899",
    colorBackground: "#fffcfa",
    colorText: "#171717",
    colorTextSecondary: "#7a7370",
    colorInputBackground: "#f7f2ef",
    colorInputText: "#171717",
    colorNeutral: "#171717",
    borderRadius: "0.75rem",
  },
};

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
  const { resolvedTheme } = useTheme();

  if (!isLoaded) {
    return (
      <div
        aria-hidden
        className="h-7 w-7 shrink-0 animate-pulse rounded-full bg-muted/60 ring-1 ring-border/60"
      />
    );
  }

  const variables =
    resolvedTheme === "light" ? CLERK_VARIABLES.light : CLERK_VARIABLES.dark;

  return (
    <UserButton
      appearance={{ variables }}
      userProfileProps={{
        appearance: {
          variables,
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
