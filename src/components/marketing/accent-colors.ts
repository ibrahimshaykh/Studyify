/** Accent gradient hexes mirroring `--accent-from`/`--accent-to` in globals.css for each theme. */
export const ACCENT_COLORS = {
  light: { from: "#ec4899", to: "#f97316" },
  dark: { from: "#f472b6", to: "#fb923c" },
} as const;

/**
 * The four-hue jellyfish palette used across the app's living backdrops
 * (accent pink + orange plus the teal/indigo chart hues -- see
 * --chart-3/--chart-4 in globals.css and AbyssBackdrop). Mirroring it in the
 * marketing hero's galaxy keeps the whole product's bioluminescence on one
 * colorful-but-on-brand palette instead of a flat pink→orange gradient.
 */
export const JELLY_PALETTE = {
  // A broader on-brand spread than the 4 chart hues: several shades of the
  // accent pink/rose/orange/amber plus neon teal, cyan, indigo and purple —
  // so the galaxy reads as many-coloured and vivid, never a wall of one pink,
  // while every hue still sits in the theme's warm-magenta-to-cool family.
  light: ["#ec4899", "#f43f5e", "#f97316", "#f59e0b", "#0d9488", "#06b6d4", "#6366f1", "#a855f7"],
  dark: ["#f472b6", "#fb7185", "#fb923c", "#fbbf24", "#2dd4bf", "#22d3ee", "#818cf8", "#c084fc"],
} as const;

/** Resolves the four-hue jellyfish palette for a theme, defaulting to dark. */
export function resolveJellyPalette(resolvedTheme: string | undefined): readonly string[] {
  return resolvedTheme === "light" ? JELLY_PALETTE.light : JELLY_PALETTE.dark;
}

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
