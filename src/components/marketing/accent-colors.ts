/** Accent gradient hexes mirroring `--accent-from`/`--accent-to` in globals.css for each theme. */
export const ACCENT_COLORS = {
  light: { from: "#ec4899", to: "#f97316" },
  dark: { from: "#f472b6", to: "#fb923c" },
} as const;

/**
 * Resolves the accent gradient colors for a given resolved theme, defaulting
 * to dark. Lives in its own module (rather than scroll-hero-scene.tsx, which
 * re-exports it) so consumers outside the hero — e.g. the auth backdrop —
 * don't pull the whole 3D scene module graph into their bundle for two hexes.
 */
export function resolveAccentColors(resolvedTheme: string | undefined): {
  from: string;
  to: string;
} {
  return resolvedTheme === "light" ? ACCENT_COLORS.light : ACCENT_COLORS.dark;
}
