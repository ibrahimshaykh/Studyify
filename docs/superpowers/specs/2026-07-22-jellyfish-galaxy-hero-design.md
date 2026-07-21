# Jellyfish Galaxy Hero — Design

## Goal

Replace the marketing page's scroll-driven single "hero" jellyfish with a single
unified field of jellyfish arranged like a galaxy — no distinct hero instance,
denser and brighter toward a visual "core," sparser and dimmer at the edges —
and make this one scene the experience for every device (no separate
low-power/mobile tier). Scope is strictly the marketing hero: nothing on other
pages changes, including the auth backdrop, which reuses the same underlying
swarm component today.

## Non-goals / explicit constraints

- Do not change `src/components/auth/auth-backdrop.tsx`'s visual behavior. It
  renders `JellyfishSwarm` directly with today's river layout; that must keep
  working unchanged.
- Do not change anything outside the marketing hero (nav, architecture reveal,
  final CTA copy/layout, other app routes).
- `prefers-reduced-motion` keeps its existing fallback (`ReducedMotionFallback`
  video) — this is an accessibility concern, orthogonal to the device-power
  tiering being removed.

## Current state (for reference)

- `scroll-hero-scene.tsx` renders a single `Jellyfish` (custom glass/transmission
  material) whose position/rotation/scale is driven entirely by
  `scrollYProgress` (rotation, mid-scroll "burst" pulses, per-card-boundary
  "recede" dips, and a final dart-offscreen exit near the closing CTA), plus a
  background `JellyfishSwarm` (a diagonal flowing "river" of small instanced
  jellyfish with cursor-ray repulsion and a cursor-following point light).
- Four feature cards (`FeatureOrbitCard3D`) orbit the central jellyfish in an
  elliptical carousel, position driven by the same `scrollYProgress`.
- `MarketingPage` picks between this "capable" scene and a fully static
  `LowPowerHeroScene` + `LowPowerFeatureGrid` tier, via a cheap static device
  check (`useIsLowPowerDevice`) plus a runtime `PerformanceMonitor` decline
  callback that force-downgrades a struggling "capable" device mid-session.
- `JellyfishSwarm` already supports an `isLowPower` prop that drops
  `clearcoat`/`DoubleSide` on its shared material for cheaper rendering.

## New design

### 1. One scene, no device tiering

- Delete `LowPowerHeroScene` and `LowPowerFeatureGrid` (marketing-only
  components, no other consumers).
- Delete the tier-switch state/logic in `MarketingPage` (`useIsLowPowerDevice`
  call there, `forcedLowPower` state, `PerformanceMonitor`'s `onDecline` wiring,
  the `useStaticTier` branch). `MarketingPage` renders one hero scene and one
  feature-card treatment unconditionally.
- `use-low-power-device.ts` (the hook module) is **not** deleted — it's still
  used by `auth-backdrop.tsx`. Only the marketing page stops calling it.
- The single scene defaults to the cheaper end of `JellyfishSwarm`'s existing
  settings (`isLowPower`-equivalent: no clearcoat, no DoubleSide) and a
  conservative instance count, so it's the same experience everywhere rather
  than tuned for high-end first. `ScrollHeroScene`'s `PerformanceMonitor` and
  its `onDecline` prop are removed entirely — with no fallback tier left to
  swap to, it would have nothing to call.

### 2. Galaxy field (new layout mode on the shared swarm engine)

- `jellyfish-swarm.tsx`'s instancing engine (single `InstancedMesh`, per-pod
  drift/tumble, cursor-ray repulsion, cursor point light, tentacle-wiggle
  shader, color-mix system) is kept and reused as-is.
- Add a second position-distribution function alongside the existing
  `waveHomePosition` (river): a spiral/galaxy distribution, e.g. pods placed
  along a small number of logarithmic-ish spiral arms radiating from a
  center point, with the same triangular-offset jitter technique already used
  for the river's lateral spread so it reads as organic rather than a drawn
  curve. Distance-from-center feeds both instance scale and emissive
  intensity, so pods near the core render bigger and brighter and pods toward
  the arms' outer ends render smaller and dimmer — this is what sells "core"
  vs "edge" without a visually distinct hero instance.
- `JellyfishSwarm` takes a `layout: "river" | "galaxy"` prop (default
  `"river"`, preserving `auth-backdrop.tsx`'s call site unchanged with zero
  edits there). The marketing hero passes `layout="galaxy"`.
- Burst-into-shards stays as a per-pod periodic event, retimed to trigger on
  each pod's own elapsed-time cycle instead of "reaching the river's end"
  (there's no more linear river to reach the end of).

### 3. Motion

- No scroll-driven position/rotation/scale for the field itself. Every pod's
  motion is the existing autonomous drift + slow tumble around its spiral-arm
  home position, entirely a function of the clock (as it already is today for
  the river).
- Cursor-ray repulsion and the cursor-following point light are unchanged —
  same math, same feel as today's swarm.

### 4. Feature cards

- Each of the 4 `FeatureOrbitCard3D` cards gets a fixed 3D anchor point chosen
  among the spiral field (spread across different angles/depths) instead of
  computing an orbit angle from scroll. A small drift (reusing `computeDrift`)
  is applied on top of the fixed anchor so each card breathes gently in place
  rather than looking pasted on.
- Each card keeps its existing scroll-window fade in/out (`localT`/opacity
  logic) exactly as today — only the position math changes.

### 5. Scroll's remaining role

- Scroll drives only: each card's fade-in/out window, and a whole-scene
  fade-out as the user approaches the closing CTA (replacing today's single
  jellyfish "dart offscreen" exit — the entire galaxy dims/fades together
  instead of one object flying off).
- The one-shot camera intro descent on mount (`IntroCameraDescent`) is
  untouched — it's already independent of scroll.

### 6. Files touched

- `src/components/marketing/scroll-hero-scene.tsx` — remove `Jellyfish` and its
  scroll-driven helpers (`scrollProgressToRotation`, `scrollProgressToBurstScale`,
  `scrollProgressToRecedeScale`, `scrollProgressToExitOffset` insofar as they're
  jellyfish-specific — replaced by a whole-scene fade-out near the CTA);
  rework `FeatureOrbitCard3D` positioning to fixed anchors + drift; pass
  `layout="galaxy"` to `JellyfishSwarm`.
- `src/components/marketing/jellyfish-swarm.tsx` — add the spiral distribution
  function and the `layout` prop; core-vs-edge scale/brightness gradient;
  retime burst triggering to per-pod cycles.
- `src/components/marketing/marketing-page.tsx` — remove tier-switch logic.
- Delete `src/components/marketing/low-power-hero-scene.tsx` and
  `low-power-feature-grid.tsx` and their test files.
- Update `src/components/marketing/scroll-hero-scene.test.tsx`,
  `jellyfish-swarm.test.tsx`, and `marketing-page.test.tsx` to match.
- No changes to `src/components/auth/auth-backdrop.tsx` or
  `src/components/marketing/use-low-power-device.ts`.

## Testing

- Unit tests for the new spiral distribution function (pure function, same
  testing style as `waveHomePosition`/`computeDrift` today).
- Unit tests for the new fixed-anchor + drift card positioning.
- Update/remove tests tied to deleted scroll-driven jellyfish helpers and the
  deleted low-power components.
- `marketing-page.test.tsx` updated to assert a single unconditional render
  path (no tier branching).
