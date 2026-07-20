# Low-power static hero Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the marketing hero's scroll-driven 3D orbit cards with a static, reveal-on-scroll layout on low-power devices, since their per-frame `Html transform` DOM writes (not GPU materials) are the likely remaining cause of reported lag.

**Architecture:** `MarketingPage` becomes a client component that picks between two full hero+feature-grid pairs based on a device-tier signal: the existing static check (phone-width/low-core-count), OR a new one-way runtime flag set by the capable scene's `PerformanceMonitor.onDecline`. The capable pair (`ScrollHeroScene` + `FeatureGrid`) is simplified back to always-full-quality now that its own local low-power material branching is superseded by this page-level swap. A new minimal pair (`LowPowerHeroScene` + `LowPowerFeatureGrid`) reuses the existing `Jellyfish`/`JellyfishSwarm`/`IntroCameraDescent` pieces (made reusable) and the dashboard's existing `GlowCard`+`BorderBeam` card pattern.

**Tech Stack:** Next.js (App Router), React Three Fiber / drei / postprocessing, framer-motion, Tailwind, Vitest + @testing-library/react.

## Global Constraints

- No new npm dependencies — everything needed (`useMotionValue`, `GlowCard`, `BorderBeam`, drei's `PerformanceMonitor`) already exists in this codebase.
- Reuse existing primitives over building new ones: the static feature cards use `GlowCard` + `BorderBeam` exactly as already composed in `src/app/(dashboard)/dashboard/page.tsx:134-149`, not a new card component.
- `docs/` is gitignored in this repo (`.gitignore:41`) — this plan's own commits to `docs/superpowers/plans/` and the earlier spec commit are temporary per explicit user request; before the final deploy, untrack `docs/` again (`git rm --cached`) to restore the repo's normal convention. This is a step in the final task, not something to do per-commit.
- Match existing test conventions exactly: Vitest + `@testing-library/react`, mock `next/navigation`'s `useRouter` wherever a `SignUpButton` renders, never render an R3F `<Canvas>` component directly in a test (this codebase only unit-tests the pure functions R3F components use, never the Canvas tree itself — `jsdom` has no WebGL). `IntersectionObserver` and `matchMedia` are already polyfilled globally in `vitest.setup.ts`.
- Every new/modified file keeps `npx tsc --noEmit` clean (pre-existing unrelated errors in `*.test.ts(x)` files under `src/lib`/`src/models` are out of scope and already present before this plan).

---

### Task 1: Extract `useCanvasFrameloop` shared hook

**Files:**
- Create: `src/components/marketing/use-canvas-frameloop.ts`
- Modify: `src/components/marketing/scroll-hero-scene.tsx:505-534` (the tab-visibility/theme-wave state block inside `ScrollHeroScene`, replaced in Task 4 — this task only creates the new hook)

**Interfaces:**
- Produces: `useCanvasFrameloop(): "always" | "never"` — a hook with no params, used directly as an R3F `<Canvas frameloop={...}>` prop value. Consumed by Task 4 (`ScrollHeroScene`) and Task 5 (`LowPowerHeroScene`).

This hook has no existing precedent for a dedicated unit test in this codebase (the same is true of `useIsLowPowerDevice`, which also has no test file) — `jsdom`'s `document.hidden`/custom-event dispatch plumbing makes a meaningful automated test more effort than value here; it's verified through the two consuming components' manual/dev-server testing instead. This is a deliberate, stated choice, not a skipped step.

- [ ] **Step 1: Write the hook**

```ts
// src/components/marketing/use-canvas-frameloop.ts
"use client";

import { useEffect, useState } from "react";

/**
 * Whether an R3F Canvas's frameloop should run, as the exact `"always" |
 * "never"` value the `frameloop` prop on `<Canvas>` expects.
 *
 * Stops rendering in the two cases where it's pure waste or actively
 * harmful: the browser tab is hidden, or the theme-toggle wave view
 * transition is running (see ThemeToggle -- the wave visibly stutters if
 * WebGL keeps competing with it for GPU/main-thread time, and a frozen last
 * frame is imperceptible for the 0.6s wipe). Shared by every full-viewport
 * background Canvas on the marketing page -- neither pause reason is
 * specific to the capable or low-power hero tier.
 */
export function useCanvasFrameloop(): "always" | "never" {
  const [isTabVisible, setIsTabVisible] = useState(true);
  const [isThemeWaving, setIsThemeWaving] = useState(false);

  useEffect(() => {
    function handleVisibilityChange() {
      setIsTabVisible(!document.hidden);
    }
    function handleWaveStart() {
      setIsThemeWaving(true);
    }
    function handleWaveEnd() {
      setIsThemeWaving(false);
    }
    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("studify:theme-wave-start", handleWaveStart);
    window.addEventListener("studify:theme-wave-end", handleWaveEnd);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("studify:theme-wave-start", handleWaveStart);
      window.removeEventListener("studify:theme-wave-end", handleWaveEnd);
    };
  }, []);

  return isTabVisible && !isThemeWaving ? "always" : "never";
}
```

- [ ] **Step 2: Type-check**

Run: `npx tsc --noEmit`
Expected: no new errors mentioning `use-canvas-frameloop.ts`.

- [ ] **Step 3: Commit**

```bash
git add src/components/marketing/use-canvas-frameloop.ts
git commit -m "refactor: extract useCanvasFrameloop hook for reuse by the low-power hero"
```

---

### Task 2: Extract shared reveal variants, update `FinalCta`

**Files:**
- Create: `src/components/marketing/reveal-variants.ts`
- Modify: `src/components/marketing/final-cta.tsx`
- Test: `src/components/marketing/final-cta.test.tsx` (existing, must still pass unchanged — do not edit this file)

**Interfaces:**
- Produces: `revealContainer: Variants`, `revealItem: Variants` (from `framer-motion`) — consumed by `FinalCta` (this task) and `LowPowerFeatureGrid` (Task 6).

- [ ] **Step 1: Confirm the existing FinalCta test currently passes (baseline)**

Run: `npx vitest run src/components/marketing/final-cta.test.tsx`
Expected: PASS (2 tests) — this is the regression baseline the rest of this task must not break.

- [ ] **Step 2: Create the shared variants module**

```ts
// src/components/marketing/reveal-variants.ts
import type { Variants } from "framer-motion";

/**
 * Shared "rises into view" stagger pair for whileInView sections: a
 * container that staggers its children in, and an item that lifts + scales
 * + dissolves from blur. Originally FinalCta's closing-beat animation;
 * shared with LowPowerFeatureGrid so both of the marketing page's
 * reveal-on-scroll sections read as the same system.
 */
export const revealContainer: Variants = {
  hidden: {},
  visible: { transition: { staggerChildren: 0.18, delayChildren: 0.1 } },
};

export const revealItem: Variants = {
  hidden: { opacity: 0, y: 48, scale: 0.94, filter: "blur(8px)" },
  visible: {
    opacity: 1,
    y: 0,
    scale: 1,
    filter: "blur(0px)",
    transition: { type: "spring", stiffness: 110, damping: 18 },
  },
};
```

- [ ] **Step 3: Update `final-cta.tsx` to use the shared variants**

Replace the top of the file (imports and the local `container`/`item` consts):

```tsx
"use client";

import { motion, useReducedMotion } from "framer-motion";
import { Spotlight } from "@/components/aceternity/spotlight";
import { AnimatedGradientText } from "@/components/magicui/animated-gradient-text";
import { revealContainer, revealItem } from "@/components/marketing/reveal-variants";
import { SignUpButton } from "@/components/marketing/sign-up-button";
```

(This removes the `import type { Variants } from "framer-motion";` line and the local `const container: Variants = {...}` / `const item: Variants = {...}` blocks entirely — `Variants` is no longer referenced directly in this file.)

Then update the two usages inside the component:

```tsx
  return (
    <motion.section
      className="relative flex flex-col items-center gap-6 pb-24 text-center"
      initial="hidden"
      whileInView="visible"
      viewport={{ once: true, amount: 0.4 }}
      variants={revealContainer}
    >
      {scrim}
      <Spotlight className="left-1/2 top-1/2 h-160 w-160 -translate-x-1/2 -translate-y-1/2 opacity-30" />
      <motion.h2 variants={revealItem} className="text-4xl font-bold tracking-tight sm:text-5xl">
        {headline}
      </motion.h2>
      <motion.p variants={revealItem} className="max-w-xl text-lg text-muted-foreground">
        {subhead}
      </motion.p>
      <motion.div variants={revealItem}>
        <SignUpButton />
      </motion.div>
    </motion.section>
  );
```

- [ ] **Step 4: Run the existing test to confirm no regression**

Run: `npx vitest run src/components/marketing/final-cta.test.tsx`
Expected: PASS (2 tests), identical to Step 1's baseline.

- [ ] **Step 5: Type-check**

Run: `npx tsc --noEmit`
Expected: no new errors mentioning `reveal-variants.ts` or `final-cta.tsx`.

- [ ] **Step 6: Commit**

```bash
git add src/components/marketing/reveal-variants.ts src/components/marketing/final-cta.tsx
git commit -m "refactor: extract FinalCta's reveal stagger variants for reuse"
```

---

### Task 3: Make `Jellyfish` reusable without a scroll story; export shared scene pieces

**Files:**
- Modify: `src/components/marketing/scroll-hero-scene.tsx` (multiple regions, detailed below)
- Test: `src/components/marketing/scroll-hero-scene.test.tsx` (existing, must still pass unchanged — do not edit this file)

**Interfaces:**
- Produces: `Jellyfish` now exported with `scrollYProgress` **optional**; `IntroCameraDescent`, `LoadingPlaceholder`, `ReducedMotionFallback` now exported. All consumed by Task 5 (`LowPowerHeroScene`).
- Consumes: nothing new.

The mathematical claim this task depends on — that a MotionValue permanently at `0` produces `Jellyfish`'s resting pose — is already proven by the existing, unchanged tests in `scroll-hero-scene.test.tsx`: `scrollProgressToRotation(0) === 0`, `scrollProgressToBurstScale(0) ≈ 1`, `scrollProgressToRecedeScale(0) ≈ 1`, and `scrollProgressToExitOffset(0) === 0`. No new test is needed for the optional-prop behavior itself; Step 3 below is this task's regression check.

- [ ] **Step 1: Confirm the existing scroll-hero-scene tests currently pass (baseline)**

Run: `npx vitest run src/components/marketing/scroll-hero-scene.test.tsx`
Expected: PASS (16 tests).

- [ ] **Step 2: Add the `useMotionValue` import**

In `scroll-hero-scene.tsx`, change:

```tsx
import { motion, useReducedMotion, useScroll, useSpring, useTransform } from "framer-motion";
```

to:

```tsx
import { motion, useMotionValue, useReducedMotion, useScroll, useSpring, useTransform } from "framer-motion";
```

- [ ] **Step 3: Make `Jellyfish` accept optional `scrollYProgress` and export it**

Replace the function signature and the three `useTransform` lines (currently lines 128-144):

```tsx
export function Jellyfish({
  scrollYProgress,
  pointer,
}: {
  scrollYProgress?: import("framer-motion").MotionValue<number>;
  pointer: RefObject<{ x: number; y: number }>;
}) {
  const { resolvedTheme } = useTheme();
  const { from, to } = resolveAccentColors(resolvedTheme);
  const groupRef = useRef<Group>(null);
  const bellRef = useRef<Mesh>(null);
  const tentacleRefs = useRef<(Mesh | null)[]>([]);
  // A constant, never-updated source when there's no scroll story to drive
  // (the low-power tier): every scrollProgressTo* helper below resolves to
  // its resting value at progress 0 (rotation 0, burst/recede scale 1, exit
  // offset 0 -- see scroll-hero-scene.test.tsx), so the jellyfish naturally
  // holds a fixed idle pose without a second code path.
  const staticProgress = useMotionValue(0);
  const progress = scrollYProgress ?? staticProgress;
  const rotation = useTransform(progress, [0, 1], [0, scrollProgressToRotation(1)]);
  const burstScale = useTransform(progress, (v) => scrollProgressToBurstScale(v));
  const recedeScale = useTransform(progress, (v) => scrollProgressToRecedeScale(v));
```

Then inside the `useFrame` callback, change the one remaining direct `scrollYProgress` reference (currently `scrollProgressToExitOffset(scrollYProgress.get())`):

```tsx
    groupRef.current.position.set(
      JELLY_POSITION.x,
      JELLY_POSITION.y + scrollProgressToExitOffset(progress.get()),
      JELLY_POSITION.z,
    );
```

- [ ] **Step 4: Remove the `isLowPower` material branch on the bell, revert to unconditional `MeshTransmissionMaterial`**

Replace the comment and the `<Sphere>` block (currently lines 198-242):

```tsx
        {/* Bell: a squashed dome rendered as premium translucent gel/glass.
            transmission=1 re-renders the ENTIRE scene into a private
            offscreen buffer every frame just to fake refraction -- the most
            expensive thing in this scene, but a genuinely necessary cost:
            the actual dominant cause of the reported scroll lag turned out
            to be the feature cards' per-frame Html-transform DOM writes
            (see docs/superpowers/specs/2026-07-20-low-power-static-hero-
            design.md), not this material. Devices where that turns out not
            to be true entirely skip this component in favor of
            LowPowerHeroScene rather than getting a cheaper version of it in
            place -- so there's no low-power branch here anymore. The scale
            prop is only the first-paint pose -- useFrame overwrites it
            every frame with the propulsion stroke. */}
        <Sphere ref={bellRef} args={[1.4, 64, 64]} scale={[1, BELL_BASE_SQUASH, 1]} position={[0, 0.3, 0]}>
          <MeshTransmissionMaterial
            transmission={1}
            resolution={320}
            samples={5}
            thickness={0.4}
            roughness={0.25}
            ior={1.2}
            chromaticAberration={0.02}
            distortion={0.2}
            distortionScale={0.3}
            temporalDistortion={0.1}
            color={to}
            attenuationColor={from}
            attenuationDistance={0.5}
            emissive={from}
            emissiveIntensity={0.4}
          />
        </Sphere>
```

- [ ] **Step 5: Export `LoadingPlaceholder`, `IntroCameraDescent`, and `ReducedMotionFallback`**

Change their declarations from `function X()` to `export function X()` (three separate one-word edits, no other changes to their bodies):

- `function LoadingPlaceholder()` → `export function LoadingPlaceholder()`
- `function IntroCameraDescent()` → `export function IntroCameraDescent()`
- `function ReducedMotionFallback()` → `export function ReducedMotionFallback()`

- [ ] **Step 6: Run the existing tests to confirm no regression**

Run: `npx vitest run src/components/marketing/scroll-hero-scene.test.tsx`
Expected: PASS (16 tests), identical to Step 1's baseline — none of the tested pure functions changed.

- [ ] **Step 7: Type-check**

Run: `npx tsc --noEmit`
Expected: errors will appear at this point for `ScrollHeroScene`'s own call sites (`<Jellyfish ... isLowPower={isLowPower} />` no longer matches the new signature, and the removed `isLowPower ? meshPhysicalMaterial : ...` branch's sibling code still references `isLowPower`). This is expected — Task 4 fixes `ScrollHeroScene` itself. Confirm the errors are confined to the `ScrollHeroScene` function body (roughly line 465 onward) and not elsewhere.

- [ ] **Step 8: Commit**

```bash
git add src/components/marketing/scroll-hero-scene.tsx
git commit -m "refactor: make Jellyfish reusable without a scroll story, export shared scene pieces"
```

(Committing with the known, scoped type error in `ScrollHeroScene` is acceptable here since Task 4 is the very next task and fixes it — if your workflow requires a clean `tsc` at every commit, squash Tasks 3 and 4 into one commit instead.)

---

### Task 4: Simplify `ScrollHeroScene` — remove local low-power state, add `onPerfDecline`

**Files:**
- Modify: `src/components/marketing/scroll-hero-scene.tsx` (the `ScrollHeroScene` function and its imports; also removes the now-unused `useIsLowPowerDevice` re-export)
- Test: `src/components/marketing/scroll-hero-scene.test.tsx` (existing, must still pass unchanged)

**Interfaces:**
- Consumes: `useCanvasFrameloop` (Task 1).
- Produces: `ScrollHeroScene` now requires an `onPerfDecline: () => void` prop. Consumed by Task 7 (`MarketingPage`).

By construction after this task, `ScrollHeroScene` only ever mounts for devices that already passed the static low-power check one level up (Task 7) — so it no longer needs to make that check itself, and its runtime `PerformanceMonitor` no longer needs to hold local downgrade state, since a decline now unmounts this whole component (via the parent swapping to `LowPowerHeroScene`) rather than downgrading it in place.

- [ ] **Step 1: Update the React import (drop now-unused `useEffect`/`useState`)**

Change:

```tsx
import { Suspense, useEffect, useRef, useState } from "react";
```

to:

```tsx
import { Suspense, useRef } from "react";
```

- [ ] **Step 2: Add the `useCanvasFrameloop` import, remove the `useIsLowPowerDevice` re-export**

Replace (currently lines 465-469):

```tsx
// Moved to its own module so non-hero consumers (auth backdrop) don't pull
// this file's heavy import graph; re-exported here so existing imports and
// tests keep working unchanged.
export { useIsLowPowerDevice } from "@/components/marketing/use-low-power-device";
import { useIsLowPowerDevice } from "@/components/marketing/use-low-power-device";
```

with:

```tsx
import { useCanvasFrameloop } from "@/components/marketing/use-canvas-frameloop";
```

(Nothing else imports `useIsLowPowerDevice` via this file's re-export — `AuthBackdrop` already imports it directly from `@/components/marketing/use-low-power-device`, confirmed by grep before writing this plan.)

- [ ] **Step 3: Replace the whole `ScrollHeroScene` function body**

```tsx
export function ScrollHeroScene({ onPerfDecline }: { onPerfDecline: () => void }) {
  const { scrollYProgress } = useScroll();
  // The single biggest smoothness fix: mouse wheels (and trackpad flicks at
  // the end of their momentum) deliver scroll position in discrete jumps,
  // so anything bound 1:1 to raw scrollYProgress visibly "steps" no matter
  // how fast the GPU is. This spring re-times those jumps into a continuous
  // curve -- every scroll-driven animation (card revolution, jellyfish
  // rotation/burst) reads the sprung value and glides between wheel ticks
  // instead of teleporting.
  const smoothScrollProgress = useSpring(scrollYProgress, {
    stiffness: 100,
    damping: 30,
    restDelta: 0.0001,
  });
  // A ref instead of state: mousemove fires far faster than React should
  // re-render for, and setState here was re-rendering the whole Canvas tree
  // on every pointer move -- a real source of the reported stutter. useFrame
  // reads pointer.current directly every frame instead, bypassing React's
  // render lifecycle entirely for this value.
  const pointer = useRef({ x: 0, y: 0 });
  const prefersReducedMotion = useReducedMotion();
  const { resolvedTheme } = useTheme();
  const { from, to } = resolveAccentColors(resolvedTheme);
  const frameloop = useCanvasFrameloop();

  if (prefersReducedMotion) {
    return <ReducedMotionFallback />;
  }

  return (
    // The whole canvas fades in on mount so nothing in the scene "pops"
    // into existence -- any late asset swap happens behind the fade.
    <motion.div
      aria-hidden="true"
      className="fixed inset-0 -z-10"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 1.6, ease: "easeOut" }}
      onPointerMove={(e) => {
        pointer.current.x = (e.clientX / window.innerWidth) * 2 - 1;
        pointer.current.y = (e.clientY / window.innerHeight) * 2 - 1;
      }}
    >
      {/* dpr capped at 2, not the OS-reported device pixel ratio (up to 3 on
          high-DPI phones/laptops) -- 2x is the established perceptual
          ceiling: past it, extra resolution is imperceptible at normal
          viewing distance while fragment-shader cost still scales with the
          *square* of dpr (every shader in the scene pays for every pixel).
          This component only ever mounts on devices that already passed
          the static low-power check (see MarketingPage), so this cap
          governs the capable tier specifically -- LowPowerHeroScene will
          use the same cap for the same reason. antialias is off because
          EffectComposer below renders through its own offscreen buffers,
          making the canvas's built-in MSAA pure waste; high-performance
          requests the discrete GPU on dual-GPU laptops. */}
      <Canvas
        camera={{ position: [0, 8, 11] }}
        dpr={[1, 2]}
        frameloop={frameloop}
        gl={{ antialias: false, powerPreference: "high-performance" }}
      >
        {/* Watches actually-measured frame time (not device specs) and
            fires onDecline if it stays below the lower bound for most of a
            rolling ~2.5s window (default iterations=10 @ ms=250,
            threshold=0.75) -- this is what catches integrated-GPU laptops
            the static device-tier check (in MarketingPage) misses. Bounds
            are set low (24fps floor, not drei's 40/60 default) deliberately:
            this scene's own transient heavy frames (the swarm's burst
            window, the intro camera descent) shouldn't be mistaken for
            sustained struggle. onDecline reports up to MarketingPage, which
            swaps this whole scene out for LowPowerHeroScene -- there's
            nothing left to downgrade in place here once that happens, so
            this component holds no low-power state of its own. */}
        <PerformanceMonitor bounds={() => [24, 60]} onDecline={onPerfDecline} />
        <IntroCameraDescent />
        {/* Kept dim on purpose: the jellyfish swarm below should mostly read
            as dark silhouettes, lighting up only near the cursor's point
            light (see JellyfishSwarm). The main jellyfish stays visible via
            its own MeshTransmissionMaterial emissive glow. */}
        <ambientLight intensity={0.15} />
        <pointLight position={[5, 5, 5]} intensity={0.35} color={to} />
        <pointLight position={[-5, -3, 2]} intensity={0.25} color={from} />
        <Suspense fallback={<LoadingPlaceholder />}>
          <Jellyfish scrollYProgress={smoothScrollProgress} pointer={pointer} />
          <JellyfishSwarm accentFrom={from} accentTo={to} isLowPower={false} />
          <FeatureOrbitCards scrollYProgress={smoothScrollProgress} />
          {/* Environment generated LOCALLY from light panels instead of
              preset="city": the preset downloads an HDRI from a CDN at load
              time, and a slow or cold fetch left the whole scene stuck on
              the wireframe placeholder after a refresh. Lightformers cost
              one tiny offscreen render at startup, need zero network, and
              tint the glass reflections in the theme's own accents. */}
          <Environment resolution={256}>
            <Lightformer intensity={2} position={[5, 6, 4]} scale={[6, 4, 1]} color={to} />
            <Lightformer intensity={1.2} position={[-6, -2, 3]} scale={[5, 3, 1]} color={from} />
            <Lightformer intensity={0.6} position={[0, 4, -6]} scale={[8, 5, 1]} color="#ffffff" />
          </Environment>
          {/* Compile every shader and upload every texture DURING the
              suspense phase instead of on the first visible frame -- the
              synchronous first-frame compile was the visible "stops for a
              moment then resumes" hitch right after the scene swapped in. */}
          <Preload all />
        </Suspense>
        {/* Soft bioluminescent glow: only bright emissive/highlight areas
            (the jellyfish's emissive bell/tentacles) bloom, giving a
            deep-sea aesthetic without washing out the feature cards.
            multisampling=0 disables the composer's default 8x MSAA offscreen
            buffers -- with a soft-glass hero, tiny swarm dots, and mipmap-
            blurred bloom, 8x MSAA is nearly invisible but far from free. */}
        <EffectComposer multisampling={0}>
          <Bloom intensity={0.95} luminanceThreshold={0.18} luminanceSmoothing={0.3} mipmapBlur />
        </EffectComposer>
      </Canvas>
    </motion.div>
  );
}
```

- [ ] **Step 4: Run the existing tests to confirm no regression**

Run: `npx vitest run src/components/marketing/scroll-hero-scene.test.tsx`
Expected: PASS (16 tests).

- [ ] **Step 5: Type-check the whole project**

Run: `npx tsc --noEmit`
Expected: no errors in `scroll-hero-scene.tsx`. (`marketing-page.tsx` will now show an error because `<ScrollHeroScene />` is called there without the new required `onPerfDecline` prop — that's expected and fixed in Task 7. Confirm no other files are affected.)

- [ ] **Step 6: Commit**

```bash
git add src/components/marketing/scroll-hero-scene.tsx
git commit -m "refactor: remove ScrollHeroScene's local low-power state, add onPerfDecline prop"
```

---

### Task 5: Create `LowPowerHeroScene`

**Files:**
- Create: `src/components/marketing/low-power-hero-scene.tsx`

**Interfaces:**
- Consumes: `Jellyfish`, `IntroCameraDescent`, `LoadingPlaceholder`, `ReducedMotionFallback` (Task 3, from `scroll-hero-scene.tsx`), `useCanvasFrameloop` (Task 1), `JellyfishSwarm` (existing, unchanged), `resolveAccentColors` (existing, unchanged).
- Produces: `LowPowerHeroScene(): JSX.Element` — a component taking no props. Consumed by Task 7 (`MarketingPage`).

No dedicated test file, matching Task 1's rationale: this component is a Canvas tree with no pure functions of its own (all of it is either already-tested pure functions reused from `scroll-hero-scene.tsx`/`jellyfish-swarm.tsx`, or R3F primitives this codebase has never unit-rendered). Verified via manual/dev-server testing.

**Revision note (post-Task-3 clarification):** the jellyfish's scroll-driven rotation/burst/recede/exit was never part of the diagnosed cost — that was always the feature cards' per-frame `Html transform` DOM writes, never touched by this component. So this scene keeps the jellyfish's full normal scroll behavior (via its own `useScroll`/`useSpring`, exactly mirroring `ScrollHeroScene`), not an idle-only pose. Task 3's optional-`scrollYProgress` design on `Jellyfish` still matters here — it's what makes this reuse possible without a second component — it's just that this scene chooses to provide a real one rather than omit it.

- [ ] **Step 1: Write the component**

```tsx
// src/components/marketing/low-power-hero-scene.tsx
"use client";

import { Canvas } from "@react-three/fiber";
import { Environment, Lightformer, Preload } from "@react-three/drei";
import { Bloom, EffectComposer } from "@react-three/postprocessing";
import { motion, useReducedMotion, useScroll, useSpring } from "framer-motion";
import { useTheme } from "next-themes";
import { Suspense, useRef } from "react";
import {
  IntroCameraDescent,
  Jellyfish,
  LoadingPlaceholder,
  ReducedMotionFallback,
} from "@/components/marketing/scroll-hero-scene";
import { JellyfishSwarm } from "@/components/marketing/jellyfish-swarm";
import { resolveAccentColors } from "@/components/marketing/accent-colors";
import { useCanvasFrameloop } from "@/components/marketing/use-canvas-frameloop";

/**
 * The low-power tier's hero: the same jellyfish + swarm as ScrollHeroScene,
 * at the same full material quality AND the same scroll-driven jellyfish
 * behavior (rotation, burst/recede pulses, the finale exit) -- none of that
 * was ever the diagnosed cost. Only the FeatureOrbitCards are gone: their
 * per-frame `Html transform` DOM writes (a full 3D-to-2D matrix recomputed
 * and written to 4 real DOM elements every frame) were the actual dominant
 * cost behind the reported lag. This scene's own `useScroll`/`useSpring`
 * mirrors ScrollHeroScene's exactly, so `Jellyfish` (which now accepts an
 * optional `scrollYProgress`, see Task 3) renders identically to how it
 * does on the capable tier.
 *
 * Full quality on purpose (MeshTransmissionMaterial, Bloom, dpr matching the
 * capable tier): see docs/superpowers/specs/2026-07-20-low-power-static-hero-design.md.
 */
export function LowPowerHeroScene() {
  const { scrollYProgress } = useScroll();
  // Same spring as ScrollHeroScene: re-times discrete wheel/trackpad jumps
  // into a continuous curve so the jellyfish's rotation/burst/recede glides
  // between ticks instead of stepping.
  const smoothScrollProgress = useSpring(scrollYProgress, {
    stiffness: 100,
    damping: 30,
    restDelta: 0.0001,
  });
  const pointer = useRef({ x: 0, y: 0 });
  const prefersReducedMotion = useReducedMotion();
  const { resolvedTheme } = useTheme();
  const { from, to } = resolveAccentColors(resolvedTheme);
  const frameloop = useCanvasFrameloop();

  if (prefersReducedMotion) {
    return <ReducedMotionFallback />;
  }

  return (
    <motion.div
      aria-hidden="true"
      className="fixed inset-0 -z-10"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 1.6, ease: "easeOut" }}
      onPointerMove={(e) => {
        pointer.current.x = (e.clientX / window.innerWidth) * 2 - 1;
        pointer.current.y = (e.clientY / window.innerHeight) * 2 - 1;
      }}
    >
      {/* dpr capped at 2 -- matches ScrollHeroScene's cap exactly (see its
          Task 4 comment for the perceptual-ceiling rationale), so crispness
          never visibly differs between tiers. */}
      <Canvas
        camera={{ position: [0, 8, 11] }}
        dpr={[1, 2]}
        frameloop={frameloop}
        gl={{ antialias: false, powerPreference: "high-performance" }}
      >
        <IntroCameraDescent />
        <ambientLight intensity={0.15} />
        <pointLight position={[5, 5, 5]} intensity={0.35} color={to} />
        <pointLight position={[-5, -3, 2]} intensity={0.25} color={from} />
        <Suspense fallback={<LoadingPlaceholder />}>
          <Jellyfish scrollYProgress={smoothScrollProgress} pointer={pointer} />
          <JellyfishSwarm accentFrom={from} accentTo={to} isLowPower={false} />
          <Environment resolution={256}>
            <Lightformer intensity={2} position={[5, 6, 4]} scale={[6, 4, 1]} color={to} />
            <Lightformer intensity={1.2} position={[-6, -2, 3]} scale={[5, 3, 1]} color={from} />
            <Lightformer intensity={0.6} position={[0, 4, -6]} scale={[8, 5, 1]} color="#ffffff" />
          </Environment>
          <Preload all />
        </Suspense>
        <EffectComposer multisampling={0}>
          <Bloom intensity={0.95} luminanceThreshold={0.18} luminanceSmoothing={0.3} mipmapBlur />
        </EffectComposer>
      </Canvas>
    </motion.div>
  );
}
```

- [ ] **Step 2: Type-check**

Run: `npx tsc --noEmit`
Expected: no errors mentioning `low-power-hero-scene.tsx`.

- [ ] **Step 3: Commit**

```bash
git add src/components/marketing/low-power-hero-scene.tsx
git commit -m "feat: add LowPowerHeroScene (full-quality jellyfish + swarm, no orbit cards)"
```

---

### Task 6: Create `LowPowerFeatureGrid`

**Files:**
- Create: `src/components/marketing/low-power-feature-grid.tsx`
- Test: `src/components/marketing/low-power-feature-grid.test.tsx`

**Interfaces:**
- Consumes: `FEATURES` (existing, from `feature-grid.tsx`), `revealContainer`/`revealItem` (Task 2), `GlowCard` (existing), `BorderBeam` (existing).
- Produces: `LowPowerFeatureGrid(): JSX.Element` — a component taking no props. Consumed by Task 7 (`MarketingPage`).

**Revision note:** in addition to the one-time reveal, this section now also gets a continuous, deliberately cheap scroll-linked parallax drift (`useScroll({ target })` → a single CSS `transform: translateY` on the section) — a real "scrolly effect," just not the kind that caused the lag. That distinction matters: this is one `useScroll`/`useTransform` pair driving one native DOM element's compositor-only transform, categorically different from the removed orbit's per-frame 3D-to-DOM matrix recomputation across 4 separate `Html transform` elements. Verified safe for this codebase's jsdom test environment: `useScroll`'s internal resize-tracking (`node_modules/motion-dom/dist/es/resize/handle-element.mjs`) guards every `ResizeObserver` call with `observer?.`, so it silently no-ops rather than throwing when `ResizeObserver` is undefined in jsdom — no new polyfill needed in `vitest.setup.ts`.

- [ ] **Step 1: Write the failing test**

```tsx
// src/components/marketing/low-power-feature-grid.test.tsx
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { FEATURES } from "./feature-grid";
import { LowPowerFeatureGrid } from "./low-power-feature-grid";

describe("LowPowerFeatureGrid", () => {
  it("renders every feature's title and body", () => {
    render(<LowPowerFeatureGrid />);
    for (const feature of FEATURES) {
      expect(screen.getByRole("heading", { name: feature.title })).toBeInTheDocument();
      expect(screen.getByText(feature.body)).toBeInTheDocument();
    }
  });

  it("stacks to a single column below sm and 2 columns at sm and up", () => {
    const { container } = render(<LowPowerFeatureGrid />);
    const grid = container.firstElementChild as HTMLElement;
    expect(grid).toHaveClass("grid-cols-1");
    expect(grid).toHaveClass("sm:grid-cols-2");
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run src/components/marketing/low-power-feature-grid.test.tsx`
Expected: FAIL with a module-not-found error for `./low-power-feature-grid`.

- [ ] **Step 3: Write the component**

```tsx
// src/components/marketing/low-power-feature-grid.tsx
"use client";

import { motion, useReducedMotion, useScroll, useTransform } from "framer-motion";
import { useRef } from "react";
import { BorderBeam } from "@/components/magicui/border-beam";
import { FEATURES } from "@/components/marketing/feature-grid";
import { revealContainer, revealItem } from "@/components/marketing/reveal-variants";
import { GlowCard } from "@/components/ui/glow-card";

const FLOAT_STAGGER_S = 0.4;
// How far the grid drifts vertically as the user scrolls it into and
// through view -- one CSS `transform: translateY` on one element, computed
// from a scroll fraction local to this section (useScroll with a target),
// not a per-frame 3D reposition. Deliberately the *cheap* kind of "scrolly
// effect": compositor-only, nothing like the removed orbit's per-frame
// Html-transform DOM writes across 4 separate elements.
const PARALLAX_DISTANCE_PX = 48;

function FeatureCard({ feature, index }: { feature: (typeof FEATURES)[number]; index: number }) {
  return (
    <GlowCard className="p-5 text-left" float floatDelay={index * FLOAT_STAGGER_S}>
      <span aria-hidden="true" className="absolute inset-x-0 top-0 h-0.5 bg-accent-gradient opacity-60" />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_20%_0%,var(--color-accent-glow),transparent_55%)] opacity-40"
      />
      <h3 className="relative font-semibold">{feature.title}</h3>
      <p className="relative mt-1 text-sm text-muted-foreground">{feature.body}</p>
      <BorderBeam />
    </GlowCard>
  );
}

/**
 * The low-power tier's feature section: a plain, static grid (2 columns at
 * the `sm` breakpoint and up, 1 below it so two cards never get cramped on
 * narrow phones) instead of the capable tier's scroll-driven 3D orbit -- the
 * orbit's per-frame Html-transform DOM writes were the actual dominant cost
 * behind the reported lag, not scroll-linked motion in general (see
 * docs/superpowers/specs/2026-07-20-low-power-static-hero-design.md). Three
 * deliberately cheap motion layers instead of one static grid: a one-time
 * whileInView stagger reveal (reusing FinalCta's exact variants), each
 * card's own idle `float` bob (GlowCard's built-in "jellyfish holding
 * position in still water" drift), and a subtle continuous parallax `y`
 * while the section is in the scroll range. Renders in normal document
 * flow -- no scroll-space spacer needed.
 */
export function LowPowerFeatureGrid() {
  const sectionRef = useRef<HTMLElement>(null);
  const prefersReducedMotion = useReducedMotion();
  const { scrollYProgress } = useScroll({
    target: sectionRef,
    offset: ["start end", "end start"],
  });
  const y = useTransform(scrollYProgress, [0, 1], [PARALLAX_DISTANCE_PX, -PARALLAX_DISTANCE_PX]);

  if (prefersReducedMotion) {
    return (
      <section ref={sectionRef} className="grid grid-cols-1 gap-4 py-16 sm:grid-cols-2">
        {FEATURES.map((feature, index) => (
          <FeatureCard key={feature.title} feature={feature} index={index} />
        ))}
      </section>
    );
  }

  return (
    <motion.section
      ref={sectionRef}
      style={{ y }}
      className="grid grid-cols-1 gap-4 py-16 sm:grid-cols-2"
      initial="hidden"
      whileInView="visible"
      viewport={{ once: true, amount: 0.4 }}
      variants={revealContainer}
    >
      {FEATURES.map((feature, index) => (
        <motion.div key={feature.title} variants={revealItem}>
          <FeatureCard feature={feature} index={index} />
        </motion.div>
      ))}
    </motion.section>
  );
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run src/components/marketing/low-power-feature-grid.test.tsx`
Expected: PASS (2 tests). (The `useScroll`/`useTransform` addition doesn't change the rendered class list or content the test asserts on -- `style={{ y }}` is a separate attribute from `className`, and `useScroll` degrades to a harmless degenerate value in jsdom rather than throwing, per the note above.)

- [ ] **Step 5: Type-check**

Run: `npx tsc --noEmit`
Expected: no errors mentioning `low-power-feature-grid.tsx`.

- [ ] **Step 6: Commit**

```bash
git add src/components/marketing/low-power-feature-grid.tsx src/components/marketing/low-power-feature-grid.test.tsx
git commit -m "feat: add LowPowerFeatureGrid (static, reveal-on-scroll feature cards)"
```

---

### Task 7: Wire up `MarketingPage`'s tier switch

**Files:**
- Modify: `src/components/marketing/marketing-page.tsx`
- Test: `src/components/marketing/marketing-page.test.tsx` (new)

**Interfaces:**
- Consumes: `useIsLowPowerDevice` (existing), `ScrollHeroScene` (Task 4's new `onPerfDecline` prop), `LowPowerHeroScene` (Task 5), `LowPowerFeatureGrid` (Task 6), `FeatureGrid` (existing, unchanged).

- [ ] **Step 1: Write the failing test**

```tsx
// src/components/marketing/marketing-page.test.tsx
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import MarketingPage from "./marketing-page";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock("@/components/marketing/scroll-hero-scene", () => ({
  ScrollHeroScene: ({ onPerfDecline }: { onPerfDecline: () => void }) => (
    <button data-testid="scroll-hero-scene" onClick={onPerfDecline}>
      capable hero
    </button>
  ),
}));

vi.mock("@/components/marketing/low-power-hero-scene", () => ({
  LowPowerHeroScene: () => <div data-testid="low-power-hero-scene" />,
}));

const originalMatchMedia = window.matchMedia;

function mockNarrowViewport(matches: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: query === "(max-width: 767px)" && matches,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}

describe("MarketingPage", () => {
  afterEach(() => {
    window.matchMedia = originalMatchMedia;
  });

  it("renders the capable hero and the orbit scroll spacer on a wide device", () => {
    mockNarrowViewport(false);
    const { container } = render(<MarketingPage />);
    expect(screen.getByTestId("scroll-hero-scene")).toBeInTheDocument();
    expect(screen.queryByTestId("low-power-hero-scene")).not.toBeInTheDocument();
    const spacer = container.querySelector('[style*="720vh"]');
    expect(spacer).not.toBeNull();
  });

  it("renders the static low-power hero and feature grid on a narrow device", () => {
    mockNarrowViewport(true);
    render(<MarketingPage />);
    expect(screen.getByTestId("low-power-hero-scene")).toBeInTheDocument();
    expect(screen.queryByTestId("scroll-hero-scene")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "AI-grounded chat" })).toBeInTheDocument();
  });

  it("swaps permanently to the static tier once the capable scene reports a perf decline", async () => {
    mockNarrowViewport(false);
    const user = userEvent.setup();
    render(<MarketingPage />);
    expect(screen.getByTestId("scroll-hero-scene")).toBeInTheDocument();

    await user.click(screen.getByTestId("scroll-hero-scene"));

    expect(screen.getByTestId("low-power-hero-scene")).toBeInTheDocument();
    expect(screen.queryByTestId("scroll-hero-scene")).not.toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run src/components/marketing/marketing-page.test.tsx`
Expected: FAIL — `MarketingPage` doesn't yet render `data-testid="low-power-hero-scene"` under a narrow viewport, and `ScrollHeroScene` isn't yet called with an `onPerfDecline` prop.

- [ ] **Step 3: Update `marketing-page.tsx`**

```tsx
// src/components/marketing/marketing-page.tsx
"use client";

import { useState } from "react";
import { Spotlight } from "@/components/aceternity/spotlight";
import { AnimatedGradientText } from "@/components/magicui/animated-gradient-text";
import { ArchitectureReveal } from "@/components/marketing/architecture-reveal";
import { FeatureGrid } from "@/components/marketing/feature-grid";
import { FinalCta } from "@/components/marketing/final-cta";
import { LowPowerFeatureGrid } from "@/components/marketing/low-power-feature-grid";
import { LowPowerHeroScene } from "@/components/marketing/low-power-hero-scene";
import { MarketingNav } from "@/components/marketing/marketing-nav";
import { ScrollHeroScene } from "@/components/marketing/scroll-hero-scene";
import { useIsLowPowerDevice } from "@/components/marketing/use-low-power-device";

export default function MarketingPage() {
  const staticLowPower = useIsLowPowerDevice();
  // Set once, from the capable scene's runtime PerformanceMonitor -- a
  // laptop that looks capable on paper (wide viewport, plenty of cores) but
  // measures as genuinely struggling gets swapped to the same static tier
  // as phones. One-way on purpose: swapping back mid-scroll would be its
  // own visible disruption, worse than staying simplified for the rest of
  // the session once a device has shown it can't keep up.
  const [forcedLowPower, setForcedLowPower] = useState(false);
  const useStaticTier = staticLowPower || forcedLowPower;

  return (
    <div className="relative min-h-screen overflow-hidden">
      {useStaticTier ? (
        <LowPowerHeroScene />
      ) : (
        <ScrollHeroScene onPerfDecline={() => setForcedLowPower(true)} />
      )}
      <Spotlight className="left-1/2 top-[-10rem] -translate-x-1/2" />
      <MarketingNav />
      <main
        className={
          useStaticTier
            ? "mx-auto flex max-w-4xl flex-col items-center px-6 pb-32 pt-4 text-center"
            : "mx-auto flex min-h-[220vh] max-w-4xl flex-col items-center px-6 pb-32 pt-4 text-center"
        }
      >
        <div className="relative flex flex-col items-center">
          {/* Soft page-background scrim so the hero copy stays readable
              over whatever the 3D scene puts behind it, in both themes,
              without drawing a visible box. */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -inset-x-24 -inset-y-16 -z-10 rounded-full bg-[radial-gradient(closest-side,color-mix(in_oklch,var(--color-background)_82%,transparent),transparent_75%)] blur-2xl"
          />
          <ArchitectureReveal>
            <h1 className="text-5xl font-bold tracking-tight sm:text-6xl">
              Study smarter with{" "}
              <AnimatedGradientText>your own notes, powered by AI</AnimatedGradientText>
            </h1>
          </ArchitectureReveal>
          <ArchitectureReveal className="mt-6">
            <p className="max-w-2xl text-lg text-muted-foreground">
              Studify turns the notes you already have into grounded answers, summaries, and quizzes —
              so you spend your time studying, not organizing.
            </p>
          </ArchitectureReveal>
        </div>
        {useStaticTier ? <LowPowerFeatureGrid /> : <FeatureGrid />}
        <FinalCta />
      </main>
    </div>
  );
}
```

(The `min-h-[220vh]` floor only applies to the capable tier — the whole point of the low-power tier is a much shorter page, and that class alone would otherwise force ~2.2 viewport-heights of blank space regardless of how short the real content is.)

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run src/components/marketing/marketing-page.test.tsx`
Expected: PASS (3 tests).

- [ ] **Step 5: Run the full test suite**

Run: `npx vitest run`
Expected: PASS, including `scroll-hero-scene.test.tsx` (16), `final-cta.test.tsx` (2), `jellyfish-swarm.test.tsx`, `feature-grid.test.tsx`, `low-power-feature-grid.test.tsx` (2), `marketing-page.test.tsx` (3), and every other existing suite untouched by this plan.

- [ ] **Step 6: Full project type-check**

Run: `npx tsc --noEmit`
Expected: no errors in any file this plan touched (pre-existing, unrelated errors in `src/lib/rate-limit.test.ts`, `src/models/note.model.test.ts`, `src/components/theme-toggle.test.tsx` are out of scope — confirm the error list, if any, is exactly that pre-existing set).

- [ ] **Step 7: Manual verification**

Run: `npm run dev`, open the marketing page in a browser:
- Wide viewport: confirm the orbiting feature cards and full scroll story still work exactly as before.
- Narrow viewport (or DevTools device toolbar at ≤767px width): confirm the jellyfish/swarm appear immediately and still rotate/pulse/tilt as you scroll (same behavior as the wide viewport, just without orbiting cards), the feature grid reveals as a 1-column (then 2-column above 640px) stack with a visible parallax drift while scrolling, and the page is dramatically shorter than before.
- Throttle CPU heavily in DevTools Performance settings on a *wide* viewport: confirm that after sustained low frame rate, the page swaps to the low-power hero/grid (this exercises the `PerformanceMonitor.onDecline` → `onPerfDecline` path that the automated test only simulates via a direct click).

- [ ] **Step 8: Commit**

```bash
git add src/components/marketing/marketing-page.tsx src/components/marketing/marketing-page.test.tsx
git commit -m "feat: MarketingPage picks capable vs low-power hero/feature-grid tier"
```

---

### Task 8: Restore the repo's docs-are-gitignored convention

**Files:**
- Modify: git index only (no file content changes)

This repo keeps `docs/` out of version control (`.gitignore:41`, see the `chore: keep internal docs and test artifacts out of the repo` precedent commit). The design spec and this plan were committed temporarily, on request, for this feature's development. Untrack them now that implementation is complete, before the final push/deploy.

- [ ] **Step 1: Untrack the docs directory**

```bash
git rm -r --cached docs/superpowers/specs/2026-07-20-low-power-static-hero-design.md docs/superpowers/plans/2026-07-20-low-power-static-hero.md
```

- [ ] **Step 2: Confirm they're now ignored, not deleted**

Run: `git status --short`
Expected: no untracked/modified entries for either file (they're ignored, matching `.gitignore`), and both files still exist on disk (`ls docs/superpowers/specs docs/superpowers/plans`).

- [ ] **Step 3: Commit**

```bash
git commit -m "chore: untrack this feature's spec/plan docs, restoring the repo's docs-stay-local convention"
```

## Revision Log

- 2026-07-20, before Task 5/6 dispatch: user feedback clarified that the jellyfish's scroll-driven rotation/burst/recede/exit was never part of the diagnosed lag (only the feature cards' per-frame `Html transform` DOM writes were). Task 5 updated so `LowPowerHeroScene` keeps the jellyfish's full normal scroll behavior via its own `useScroll`/`useSpring`, instead of the originally-planned idle-only pose. Task 6 updated to add a deliberately cheap continuous scroll-linked parallax (`useScroll({ target })` → one CSS `transform: translateY`) alongside the existing one-time reveal, instead of a purely static-after-reveal grid. Neither change affects Tasks 1-4, 7, or 8's brief text, which was already written to support this (Task 3's optional-`scrollYProgress` design on `Jellyfish` was general enough to allow either choice).
- 2026-07-20, same session, after Task 4 committed but before its review: user asked for maximum crispness ("crystal clear, 4K-like") even on low-power devices. Raised the dpr cap from 1.75 to 2 in both `ScrollHeroScene` (already committed — applied as a direct follow-up commit `81c4858` on top of Task 4's `49e8092`, since Task 4 hadn't been reviewed yet) and `LowPowerHeroScene`'s plan text (Task 5, not yet dispatched). 2 was chosen deliberately over uncapping to raw `devicePixelRatio` (up to 3 on some phones): it's the already-established perceptual ceiling in this codebase's own prior dpr-tuning history — past it, extra sharpness is imperceptible while fragment-shader cost still scales with dpr².

## Self-Review Notes

- **Spec coverage:** MarketingPage tier switch (Task 7) ✓; LowPowerHeroScene full-quality materials (Task 5) ✓; LowPowerFeatureGrid with GlowCard+BorderBeam+float+responsive grid (Task 6) ✓; Jellyfish reuse via optional scrollYProgress (Task 3) ✓; ScrollHeroScene cleanup of now-dead material branches (Tasks 3-4) ✓; JellyfishSwarm's `isLowPower` prop left untouched for AuthBackdrop (no task modifies `jellyfish-swarm.tsx` or `auth-backdrop.tsx`) ✓; docs-gitignore restoration (Task 8) ✓.
- **Type consistency:** `Jellyfish`'s `pointer` prop type (`RefObject<{ x: number; y: number }>`) is unchanged and used identically in both `ScrollHeroScene` (Task 4) and `LowPowerHeroScene` (Task 5). `JellyfishSwarm`'s `isLowPower: boolean` (unchanged, required) is passed `false` explicitly at both of its call sites post-refactor. `ScrollHeroScene`'s new `onPerfDecline: () => void` matches exactly between its Task 4 definition and Task 7's call site and mock.
- **No placeholders:** every step above has complete, runnable code or an exact command with an expected result.
