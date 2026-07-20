# Low-power static hero design

## Context

The marketing hero (`ScrollHeroScene`) has been through several rounds of perf fixes this session: GC-churn cleanup, device-tier material downgrades (skip `MeshTransmissionMaterial`/Bloom/swarm clearcoat on low-power devices), and a runtime `PerformanceMonitor` fallback for hardware the static device-tier check can't see coming (e.g. an integrated-GPU laptop). Still reported laggy on mobile after all of that.

The piece none of those rounds touched: the four feature cards (`FeatureOrbitCard3D` in [scroll-hero-scene.tsx](../../../src/components/marketing/scroll-hero-scene.tsx)) are 3D objects positioned every single frame via drei's `<Html transform>`, which writes a CSS `matrix3d` transform to real DOM nodes (with box-shadows, gradients, blur) on every `requestAnimationFrame` tick, for 4 elements, continuously, for as long as the user is inside that scroll range. That's a main-thread DOM/paint cost, entirely separate from the GPU material costs already addressed — and the most likely remaining dominant cost.

This spec replaces the scroll-driven 3D orbit with a static, reveal-on-scroll layout for low-power devices, and removes the now-unreachable material-downgrade branches this makes obsolete.

## Approach: tier switch at MarketingPage

[marketing-page.tsx](../../../src/components/marketing/marketing-page.tsx) becomes the tier switch:

```ts
const staticLowPower = useIsLowPowerDevice(); // existing hook, unchanged
const [forcedLowPower, setForcedLowPower] = useState(false);
const useStaticTier = staticLowPower || forcedLowPower;
```

- `useStaticTier` → render `LowPowerHeroScene` + `LowPowerFeatureGrid`.
- Otherwise → render `ScrollHeroScene` (now taking an `onPerfDecline` prop) + the existing `FeatureGrid` scroll spacer.
- `FinalCta` is unchanged either way — it already reveals via `whileInView`, which is the same cheap pattern this spec extends to the feature cards.

`forcedLowPower` is set once, from `ScrollHeroScene`'s existing `PerformanceMonitor.onDecline`, and never reset — a struggling laptop swaps to the full static tier permanently, consistent with the one-way ratchet already used for the material-tier ([scroll-hero-scene.tsx:485-495](../../../src/components/marketing/scroll-hero-scene.tsx#L485-L495) pattern, being replaced by this same idea one level up). This is a bigger disruption than the material swap it replaces (unmounts the whole orbit-card/spring subtree, mounts the static one instead of just swapping a material prop), which is why it's reserved for confirmed, measured struggle rather than applied speculatively.

## `LowPowerHeroScene` (new)

A minimal Canvas: `Jellyfish` (reused component, see below, with `scrollYProgress` omitted) + `JellyfishSwarm`, both at **full quality** — same `MeshTransmissionMaterial`, Bloom, swarm clearcoat/`DoubleSide`, `dpr={[1, 1.75]}` as the capable tier. Once the orbit-card cost is gone, there's no remaining reason for this tier's materials to be cheaper — that was the material-downgrade rounds' whole justification, and it no longer applies here regardless of whether this tier was reached via the static check (a phone) or the runtime fallback (a laptop caught struggling): simplest to keep one behavior rather than fork quality again inside the low-power tier itself.

Keeps `IntroCameraDescent` (one-shot, time-driven, not scroll-linked — not part of the cost problem, cheap polish). Does not include `useScroll`/`useSpring` or `FeatureOrbitCards` — there's no scroll story to drive here. Same `prefersReducedMotion` → video fallback behavior as `ScrollHeroScene` (reuse `ReducedMotionFallback`, exported from `scroll-hero-scene.tsx` alongside the existing `useIsLowPowerDevice`/`resolveAccentColors` re-exports).

## `Jellyfish` component: made reusable instead of duplicated

Rather than a second, parallel "idle jellyfish" implementation, `scrollYProgress` becomes an **optional** prop on the existing `Jellyfish` component ([scroll-hero-scene.tsx](../../../src/components/marketing/scroll-hero-scene.tsx)):

- **Provided** (capable tier): today's behavior unchanged — scroll-driven rotation, burst/recede scale, exit-offscreen finale, layered under breathing/pulse/tumble/cursor-tilt.
- **Omitted** (low-power tier): position stays at `JELLY_POSITION` (no exit offset), rotation comes from cursor-tilt only (no scroll term), scale is breathing only (burst/recede default to 1). Idle animation — breathing scale, bell propulsion stroke, tentacle sway, `Float` wobble, cursor-tilt easing — is identical in both cases, since none of it ever depended on scroll.

This also means `Jellyfish`'s own `isLowPower` prop (previously gating `MeshTransmissionMaterial` resolution/samples) is removed — every remaining caller passes full quality now (see below), so the branch has no live callers left.

## Cleanup: remove now-dead material-tier branches

With the tier decision moved to "which scene mounts" rather than "which material renders," these become unreachable or moot and should be removed rather than left as dead code:

- **`ScrollHeroScene`**: no longer calls `useIsLowPowerDevice()` or holds local `isPerfLowPower` state — by construction it only ever mounts for devices that failed the static low-power check, and the runtime-decline case now fully unmounts it (via `onPerfDecline` bubbling to `MarketingPage`) rather than downgrading it in place. `dpr` becomes flat `[1, 1.75]`. `JellyfishSwarm` is always passed `isLowPower={false}`. `PerformanceMonitor`'s `onDecline` calls the new `onPerfDecline` prop directly instead of local `setIsPerfLowPower`.
- **`Jellyfish`**: `isLowPower` prop removed entirely (see above); bell material reverts to unconditional `MeshTransmissionMaterial` at 320/5.
- **`JellyfishSwarm`**: `isLowPower` prop **stays** — `AuthBackdrop` is a genuinely separate surface (auth screens, no orbit cards, never part of this lag report) and keeps its own independent low-power material handling unchanged. Not touched by this spec.

## `LowPowerFeatureGrid` (new)

```
src/components/marketing/low-power-feature-grid.tsx
```

A `motion.section` using `whileInView`/`viewport={{ once: true, amount: 0.4 }}`, with the same container/item stagger variants `FinalCta` uses (blur + rise + scale-in, `staggerChildren: 0.18`) — extracted from [final-cta.tsx](../../../src/components/marketing/final-cta.tsx) into a small shared module (`reveal-variants.ts`) now that two places use them, rather than duplicated.

Layout: `grid grid-cols-1 sm:grid-cols-2 gap-4` of the four `FEATURES` (imported from [feature-grid.tsx](../../../src/components/marketing/feature-grid.tsx), unchanged) — single column below the `sm` breakpoint (640px) so two cards never get cramped on narrow phones, 2×2 above it. Each card is a `GlowCard` with `float` + `floatDelay={index * FLOAT_STAGGER_S}` + the accent-bar/radial-glow/`BorderBeam` treatment, copying the exact composition already used for the dashboard's feature tiles ([dashboard/page.tsx:134-149](<../../../src/app/(dashboard)/dashboard/page.tsx#L134-L149>)) — no new card primitive needed.

Renders in normal document flow — no scroll-space spacer. The low-power tier's total page height drops dramatically (no more 720vh of empty scroll spacer waiting for an orbit that no longer plays), which is itself a win for a tier we're already assuming is a phone.

## Data flow / staging (matches the originally described UX)

1. Page loads: hero copy + `LowPowerHeroScene` (jellyfish + swarm, idle only) visible immediately, no scroll needed.
2. User scrolls past the hero copy: `LowPowerFeatureGrid` reveals once (stagger, plays once), jellyfish stays in its fixed idle pose behind everything (the Canvas is `fixed inset-0`, unaffected by document scroll either way).
3. User scrolls further: `FinalCta` reveals (existing behavior, unchanged) — cards from step 2 remain visible above it in normal flow, nothing disappears.

## Testing

- `Jellyfish`: existing exported pure functions (`scrollProgressToRotation`, `scrollProgressToBurstScale`, etc.) are unaffected — they're only called when `scrollYProgress` is provided. No new pure-function surface to test beyond confirming the omitted-prop path doesn't call them.
- `LowPowerFeatureGrid`: component test that all four `FEATURES` render, and that the grid uses `grid-cols-1` below `sm`/`grid-cols-2` at `sm` and up (class assertion).
- `MarketingPage`: test that `useStaticTier` selects the right hero+grid pair, and that a simulated `onPerfDecline` call flips it permanently (calling it twice doesn't matter, no un-flip path exists).
- Manual: verify on an actual low-power phone (the original report) and confirm the runtime-fallback path by throttling CPU in DevTools on a wide viewport (bypasses the static check, should still trigger the swap after sustained low fps).

## Out of scope

- `AuthBackdrop` / its `JellyfishSwarm` low-power material handling — untouched, not implicated in this lag report.
- Any change to the capable-tier orbit experience itself (`FeatureOrbitCard3D`, `ORBIT_RADIUS_*`, occlusion) — still exactly as-is for devices that don't hit either low-power trigger.
- Restoring the runtime-fallback case to a *different* (conservative) quality tier than the static case — considered and explicitly rejected in favor of one uniform `LowPowerHeroScene` behavior, revisit only if the runtime-fallback case specifically is still reported laggy after this ships.
