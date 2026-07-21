# Jellyfish Galaxy Hero Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the marketing page's scroll-driven single hero jellyfish with one unified, cursor-reactive field of jellyfish arranged like a spiral galaxy (denser/brighter core, sparser/dimmer edge), remove the capable-vs-low-power device tier split so every device gets this one scene, and re-anchor the four feature cards to fixed points in the field instead of an orbit.

**Architecture:** Extend the existing `JellyfishSwarm` instanced-mesh engine (already used by both the marketing hero's background swarm and the auth backdrop) with a second, opt-in spatial layout mode (`layout="galaxy"`), selected only by the marketing hero. The auth backdrop keeps calling it with the default `layout="river"`, so its visual is untouched. `scroll-hero-scene.tsx` drops its own separate `Jellyfish` component and scroll-driven position math entirely, delegating all jellyfish rendering to `JellyfishSwarm`, and reworks the feature cards from an orbit to fixed anchors with a small organic drift. `marketing-page.tsx` drops its device-tier branch entirely.

**Tech Stack:** React 19, Next.js (App Router), @react-three/fiber + drei + postprocessing, framer-motion, Vitest + Testing Library.

## Global Constraints

- Spec source: `docs/superpowers/specs/2026-07-22-jellyfish-galaxy-hero-design.md`.
- Do not change `src/components/auth/auth-backdrop.tsx`'s behavior — it renders `JellyfishSwarm` with the default (river) layout; that path must stay byte-for-byte behaviorally identical.
- Do not delete `src/components/marketing/use-low-power-device.ts` — `auth-backdrop.tsx` still depends on it. Only stop calling it from the marketing page.
- `prefers-reduced-motion` keeps its existing `ReducedMotionFallback` video fallback.
- No other marketing-page sections (nav, architecture reveal, final CTA copy/layout) or other routes change.
- `docs/` is normally gitignored in this repo; this plan and its spec are being tracked temporarily on explicit request and must be untracked (`git rm --cached`, not deleted from disk) once the feature is verified complete, restoring the `docs-stay-local` convention (see the final task).

---

### Task 1: Galaxy layout pure functions in `jellyfish-swarm.tsx`

**Files:**
- Modify: `src/components/marketing/jellyfish-swarm.tsx`
- Test: `src/components/marketing/jellyfish-swarm.test.tsx`

**Interfaces:**
- Produces: `spiralArmAngle(radiusFraction: number, armIndex: number, armCount: number, twist: number): number`, `galaxyHomePosition(radius: number, angle: number, verticalOffset: number, depthFlatten: number, out?: Vector3Like): Vector3Like`, `galaxyCoreBoost(distanceFromCore: number, maxBoost: number): number` — all exported from `jellyfish-swarm.tsx`, all pure.

- [ ] **Step 1: Write the failing tests**

Add to `src/components/marketing/jellyfish-swarm.test.tsx` (extend the existing `import` list at the top to include `spiralArmAngle`, `galaxyHomePosition`, `galaxyCoreBoost`, then append):

```typescript
describe("spiralArmAngle", () => {
  it("starts each arm evenly spaced at radiusFraction 0", () => {
    expect(spiralArmAngle(0, 0, 3, 2.4)).toBeCloseTo(0);
    expect(spiralArmAngle(0, 1, 3, 2.4)).toBeCloseTo((Math.PI * 2) / 3);
    expect(spiralArmAngle(0, 2, 3, 2.4)).toBeCloseTo((Math.PI * 4) / 3);
  });

  it("winds by the full twist amount from radiusFraction 0 to 1", () => {
    const start = spiralArmAngle(0, 0, 3, 2.4);
    const end = spiralArmAngle(1, 0, 3, 2.4);
    expect(end - start).toBeCloseTo(2.4);
  });
});

describe("galaxyHomePosition", () => {
  it("places a point at the given polar radius/angle in x/z", () => {
    const point = galaxyHomePosition(4, 0, 0, 1);
    expect(point.x).toBeCloseTo(4);
    expect(point.z).toBeCloseTo(0);
  });

  it("flattens z by the depthFlatten factor", () => {
    const point = galaxyHomePosition(4, Math.PI / 2, 0, 0.4);
    expect(point.x).toBeCloseTo(0);
    expect(point.z).toBeCloseTo(4 * 0.4);
  });

  it("applies the vertical offset to y exactly", () => {
    const point = galaxyHomePosition(4, 0, 1.5, 0.4);
    expect(point.y).toBeCloseTo(1.5);
  });
});

describe("galaxyCoreBoost", () => {
  it("returns 1 + the full boost right at the core", () => {
    expect(galaxyCoreBoost(0, 1.6)).toBeCloseTo(2.6);
  });

  it("returns 1 (no boost) at the outer edge", () => {
    expect(galaxyCoreBoost(1, 1.6)).toBeCloseTo(1);
  });

  it("decreases monotonically from core to edge", () => {
    const near = galaxyCoreBoost(0.2, 1.6);
    const far = galaxyCoreBoost(0.8, 1.6);
    expect(near).toBeGreaterThan(far);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm test -- jellyfish-swarm`
Expected: FAIL — `spiralArmAngle`, `galaxyHomePosition`, `galaxyCoreBoost` are not exported yet.

- [ ] **Step 3: Implement the functions**

In `src/components/marketing/jellyfish-swarm.tsx`, add near the top (after the existing `waveHomePosition`/`flowParameter` block, before `burstState`):

```typescript
// Galaxy layout: how many spiral arms, how tightly they wind (extra radians
// of angle per unit of radius fraction), and the radius/depth/height bounds
// the whole field spans. Kept shallow in Z (depthFlatten) so the far edge of
// the spiral never pushes so deep it's lost in the dark and the near edge
// never reaches close enough to clip the camera.
const GALAXY_ARM_COUNT = 3;
const GALAXY_ARM_TWIST = 2.4;
const GALAXY_RADIUS_MIN = 1.2;
const GALAXY_RADIUS_MAX = 9;
const GALAXY_DEPTH_FLATTEN = 0.4;
const GALAXY_VERTICAL_SPREAD = 2.2;
// How much brighter/bigger a pod at the very core renders versus the outer
// edge -- this, not a separate "hero" instance, is what sells core vs edge.
const GALAXY_CORE_SCALE_BOOST = 1.6;
const GALAXY_CORE_LIGHTNESS_BOOST = 0.22;

/**
 * The angle (radians) of a point on one spiral arm at a given fraction of
 * the field's radius: arms start GALAXY_ARM_COUNT-evenly-spaced apart and
 * wind by `twist` extra radians as radiusFraction grows from 0 to 1, so the
 * field reads as a handful of curling arms rather than a uniform disc.
 */
export function spiralArmAngle(radiusFraction: number, armIndex: number, armCount: number, twist: number): number {
  return (armIndex / armCount) * Math.PI * 2 + radiusFraction * twist;
}

/**
 * A pod's fixed "home" position on the galaxy field: polar coordinates
 * (radius, angle) flattened in Z like the removed card orbit so depth stays
 * bounded, with a vertical offset giving the field a thin disc's worth of
 * thickness instead of a flat plane.
 */
export function galaxyHomePosition(
  radius: number,
  angle: number,
  verticalOffset: number,
  depthFlatten: number,
  out?: Vector3Like,
): Vector3Like {
  const result = out ?? { x: 0, y: 0, z: 0 };
  result.x = radius * Math.cos(angle);
  result.y = verticalOffset;
  result.z = radius * Math.sin(angle) * depthFlatten;
  return result;
}

/**
 * Multiplier applied to both scale and color lightness so pods near the
 * galaxy's core (distanceFromCore near 0) render bigger and brighter than
 * pods toward the outer edge (distanceFromCore near 1).
 */
export function galaxyCoreBoost(distanceFromCore: number, maxBoost: number): number {
  return 1 + (1 - distanceFromCore) * maxBoost;
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm test -- jellyfish-swarm`
Expected: PASS (all new + existing tests).

- [ ] **Step 5: Commit**

```bash
git add src/components/marketing/jellyfish-swarm.tsx src/components/marketing/jellyfish-swarm.test.tsx
git commit -m "feat: add galaxy spiral layout pure functions to JellyfishSwarm"
```

---

### Task 2: Wire the galaxy layout into `JellyfishSwarm`

**Files:**
- Modify: `src/components/marketing/jellyfish-swarm.tsx`

**Interfaces:**
- Consumes: `spiralArmAngle`, `galaxyHomePosition`, `galaxyCoreBoost` from Task 1; existing `waveHomePosition`, `computeDrift`, `flowParameter`, `burstState`, `triangularOffset`, `randomInRange`, `clusterParameter`.
- Produces: `export type SwarmLayout = "river" | "galaxy"`; `JellyfishSwarm` gains an optional `layout?: SwarmLayout` prop (default `"river"`) — existing call sites (`auth-backdrop.tsx`) are unaffected since they don't pass it.

- [ ] **Step 1: Add the `SwarmLayout` type and extend `SwarmPod`**

In `src/components/marketing/jellyfish-swarm.tsx`, change the `SwarmPod` type (currently just above `randomInRange`) to:

```typescript
export type SwarmLayout = "river" | "galaxy";

type SwarmPod = {
  // River-layout fields (unused when layout === "galaxy"):
  lateral: number;
  vertical: number;
  // Galaxy-layout fields (unused when layout === "river"):
  home: Vector3Like;
  distanceFromCore: number;
  // Shared fields:
  u0: number;
  flowDuration: number;
  baseScale: number;
  phase: number;
  speed: number;
  driftRadius: number;
  rotation: Vector3Like;
  tumbleSpeed: Vector3Like;
  shards: SwarmShard[];
};
```

- [ ] **Step 2: Make `createSwarmPods` layout-aware**

Replace the existing `createSwarmPods` function with:

```typescript
function createSwarmPods(layout: SwarmLayout): SwarmPod[] {
  return Array.from({ length: POD_COUNT }, (_, podIndex) => {
    const shared = {
      u0: clusterParameter(Math.random(), WAVE_CLUMPS, WAVE_CLUMP_STRENGTH),
      flowDuration: FLOW_LANES[podIndex % FLOW_LANES.length],
      baseScale: randomInRange(SWARM_SCALE_MIN, SWARM_SCALE_MAX),
      phase: randomInRange(0, Math.PI * 2),
      speed: randomInRange(DRIFT_SPEED_MIN, DRIFT_SPEED_MAX),
      driftRadius: randomInRange(DRIFT_RADIUS_MIN, DRIFT_RADIUS_MAX),
      rotation: randomAngles(),
      tumbleSpeed: randomTumble(TUMBLE_SPEED_MAX),
      shards: Array.from({ length: POD_SIZE - 1 }, () => ({
        direction: randomUnitDirection(),
        scaleRatio: randomInRange(SHARD_SCALE_MIN, SHARD_SCALE_MAX),
        rotation: randomAngles(),
        tumbleSpeed: randomTumble(SHARD_TUMBLE_SPEED_MAX),
      })),
    };

    if (layout === "galaxy") {
      // Squaring a uniform sample clusters more pods at small radii -- same
      // "cluster toward one end" idea as triangularOffset, one-sided -- so
      // the core reads as genuinely denser, not just brighter/bigger.
      const radiusFraction = Math.random() ** 2;
      const radius = GALAXY_RADIUS_MIN + (GALAXY_RADIUS_MAX - GALAXY_RADIUS_MIN) * radiusFraction;
      const armIndex = podIndex % GALAXY_ARM_COUNT;
      const angle =
        spiralArmAngle(radiusFraction, armIndex, GALAXY_ARM_COUNT, GALAXY_ARM_TWIST) + randomInRange(-0.15, 0.15);
      const verticalOffset = triangularOffset(GALAXY_VERTICAL_SPREAD) * (1 - radiusFraction * 0.6);
      return {
        ...shared,
        lateral: 0,
        vertical: 0,
        home: galaxyHomePosition(radius, angle, verticalOffset, GALAXY_DEPTH_FLATTEN),
        distanceFromCore: radiusFraction,
      };
    }

    return {
      ...shared,
      lateral: triangularOffset(WAVE_LATERAL_SPREAD),
      vertical: triangularOffset(WAVE_VERTICAL_SPREAD),
      home: { x: 0, y: 0, z: 0 },
      distanceFromCore: 0,
    };
  });
}
```

- [ ] **Step 3: Add the `layout` prop and thread it through**

Change the `JellyfishSwarm` function signature and pod creation call:

```typescript
export function JellyfishSwarm({
  accentFrom,
  accentTo,
  isLowPower,
  layout = "river",
}: {
  accentFrom: string;
  accentTo: string;
  isLowPower: boolean;
  layout?: SwarmLayout;
}) {
  const meshRef = useRef<InstancedMesh>(null);
  const lightRef = useRef<PointLight>(null);
  const pods = useMemo(() => createSwarmPods(layout), [layout]);
  // ...rest of the existing body is unchanged down to the color effect...
```

- [ ] **Step 4: Branch the per-frame position/scale math on `layout`**

In the `useFrame` callback, replace:

```typescript
      const u = flowParameter(t, pod.u0, pod.flowDuration);
      const center = waveHomePosition(u, pod.lateral, pod.vertical, scratchCenter);
      const drifted = computeDrift(center, t, pod.phase, pod.speed, pod.driftRadius, scratchDrifted);
      const { leaderScale, childScale, childTravel } = burstState(u, BURST_START_U, scratchBurst);
      // u doubles as "closeness to camera" along the river, so intrinsic
      // scale grows toward the near end on top of perspective itself. The
      // introScale factor is the mount-time birth ramp (1 forever after).
      const podScale =
        pod.baseScale * (1 + u * NEAR_SCALE_BOOST) * introScale(t, p * INTRO_STAGGER_S, INTRO_DURATION_S);
```

with:

```typescript
      const u = flowParameter(t, pod.u0, pod.flowDuration);
      let center: Vector3Like;
      let podScale: number;
      if (layout === "galaxy") {
        // Fixed spiral-arm home; only the intro ramp and core-vs-edge boost
        // (not river-style "closeness to camera") shape the scale.
        center = pod.home;
        const boost = galaxyCoreBoost(pod.distanceFromCore, GALAXY_CORE_SCALE_BOOST);
        podScale = pod.baseScale * boost * introScale(t, p * INTRO_STAGGER_S, INTRO_DURATION_S);
      } else {
        // u doubles as "closeness to camera" along the river, so intrinsic
        // scale grows toward the near end on top of perspective itself.
        center = waveHomePosition(u, pod.lateral, pod.vertical, scratchCenter);
        podScale =
          pod.baseScale * (1 + u * NEAR_SCALE_BOOST) * introScale(t, p * INTRO_STAGGER_S, INTRO_DURATION_S);
      }
      const drifted = computeDrift(center, t, pod.phase, pod.speed, pod.driftRadius, scratchDrifted);
      // The burst-into-shards cycle stays a pure function of each pod's own
      // elapsed-time progress (`u`) regardless of layout -- in river mode
      // that's "reaching the end of the river"; in galaxy mode it's simply
      // this pod's own periodic cycle, since there's no journey to finish.
      const { leaderScale, childScale, childTravel } = burstState(u, BURST_START_U, scratchBurst);
```

- [ ] **Step 5: Factor the core brightness boost into the per-pod color effect**

In the color `useEffect`, replace:

```typescript
    for (let p = 0; p < pods.length; p++) {
      const identity = podColorMixes[p];
      podColor.copy(from).lerp(to, identity.mix).offsetHSL(identity.hueJitter, 0, identity.lightnessJitter);
      mesh.setColorAt(p * POD_SIZE, podColor);
```

with:

```typescript
    for (let p = 0; p < pods.length; p++) {
      const identity = podColorMixes[p];
      const coreLightness =
        layout === "galaxy" ? (1 - pods[p].distanceFromCore) * GALAXY_CORE_LIGHTNESS_BOOST : 0;
      podColor
        .copy(from)
        .lerp(to, identity.mix)
        .offsetHSL(identity.hueJitter, 0, identity.lightnessJitter + coreLightness);
      mesh.setColorAt(p * POD_SIZE, podColor);
```

and add `layout` to that `useEffect`'s dependency array (`[accentFrom, accentTo, pods, podColorMixes, layout]`).

- [ ] **Step 6: Update the component's doc comment**

Replace the JSDoc block directly above `export function JellyfishSwarm(...)` with:

```typescript
/**
 * A dense field of tiny gel jellyfish behind the hero, in one of two spatial
 * layouts (see `SwarmLayout`): `"river"` (default) sweeps diagonally through
 * the scene as a flowing band -- used by the auth screens' background and,
 * historically, the marketing hero. `"galaxy"` arranges pods along a
 * handful of spiral arms with a denser, brighter core and a sparser, dimmer
 * edge -- used by the marketing hero. Both layouts share the same
 * instancing engine, drift/tumble, burst-into-shards cycle, per-pod color
 * mixing, and cursor interaction: hovering anywhere over the swarm pushes
 * nearby instances away (measured against the cursor's ray, so it works at
 * every depth), and a point light rides the cursor so instances glint as it
 * passes -- the surrounding scene lighting is intentionally very dim (see
 * ScrollHeroScene's / AuthBackdrop's light intensities).
 */
```

- [ ] **Step 7: Run the full existing test suite to confirm the river path is unchanged**

Run: `npm test -- jellyfish-swarm`
Expected: PASS — every existing test (`waveHomePosition`, `computeDrift`, `burstState`, etc.) still passes unmodified, confirming the default `layout="river"` path (and therefore `auth-backdrop.tsx`) behaves exactly as before.

- [ ] **Step 8: Typecheck**

Run: `npx tsc --noEmit`
Expected: no new errors.

- [ ] **Step 9: Commit**

```bash
git add src/components/marketing/jellyfish-swarm.tsx
git commit -m "feat: add galaxy layout mode to JellyfishSwarm, default to river"
```

---

### Task 3: Whole-scene fade-out function, replacing the jellyfish exit

**Files:**
- Modify: `src/components/marketing/scroll-hero-scene.tsx`
- Modify: `src/components/marketing/scroll-hero-scene.test.tsx`

**Interfaces:**
- Consumes: nothing new.
- Produces: `export function scrollProgressToGalaxyOpacity(progress: number): number`, `export function featureCardWindow(index: number, featureCount: number, sectionStart: number): { windowStart: number; windowSize: number }`.
- Removes: `scrollProgressToRotation`, `scrollProgressToBurstScale`, `scrollProgressToRecedeScale`, `scrollProgressToExitOffset` (and their tests) — these were specific to the single scroll-driven hero jellyfish, which this feature removes.

- [ ] **Step 1: Replace the old scroll-driven jellyfish tests with the new tests**

In `src/components/marketing/scroll-hero-scene.test.tsx`, replace the whole file with:

```typescript
import { describe, expect, it } from "vitest";
import { featureCardWindow, resolveAccentColors, scrollProgressToGalaxyOpacity } from "./scroll-hero-scene";

describe("featureCardWindow", () => {
  it("gives each card an equal slice of the remaining scroll range", () => {
    const first = featureCardWindow(0, 4, 0.2);
    const second = featureCardWindow(1, 4, 0.2);
    expect(first.windowSize).toBeCloseTo(0.2);
    expect(second.windowSize).toBeCloseTo(0.2);
  });

  it("starts the first card's window exactly at sectionStart", () => {
    expect(featureCardWindow(0, 4, 0.2).windowStart).toBeCloseTo(0.2);
  });

  it("places each successive card's window right after the previous one's", () => {
    const first = featureCardWindow(0, 4, 0.2);
    const second = featureCardWindow(1, 4, 0.2);
    expect(second.windowStart).toBeCloseTo(first.windowStart + first.windowSize);
  });

  it("ends the last card's window at scroll progress 1", () => {
    const last = featureCardWindow(3, 4, 0.2);
    expect(last.windowStart + last.windowSize).toBeCloseTo(1);
  });
});

describe("scrollProgressToGalaxyOpacity", () => {
  it("stays fully opaque through the main scroll journey", () => {
    expect(scrollProgressToGalaxyOpacity(0)).toBe(1);
    expect(scrollProgressToGalaxyOpacity(0.5)).toBe(1);
    expect(scrollProgressToGalaxyOpacity(0.88)).toBe(1);
  });

  it("starts fading once the closing stretch begins", () => {
    expect(scrollProgressToGalaxyOpacity(0.92)).toBeLessThan(1);
    expect(scrollProgressToGalaxyOpacity(0.92)).toBeGreaterThan(0);
  });

  it("reaches fully transparent at the end of the scroll", () => {
    expect(scrollProgressToGalaxyOpacity(1)).toBeCloseTo(0);
  });

  it("fades monotonically through the closing stretch", () => {
    const earlier = scrollProgressToGalaxyOpacity(0.9);
    const later = scrollProgressToGalaxyOpacity(0.97);
    expect(later).toBeLessThan(earlier);
  });
});

describe("resolveAccentColors", () => {
  it("returns light-theme accent hexes for 'light'", () => {
    expect(resolveAccentColors("light")).toEqual({ from: "#ec4899", to: "#f97316" });
  });

  it("returns dark-theme accent hexes for 'dark'", () => {
    expect(resolveAccentColors("dark")).toEqual({ from: "#f472b6", to: "#fb923c" });
  });

  it("defaults to dark-theme hexes for undefined/unknown theme", () => {
    expect(resolveAccentColors(undefined)).toEqual({ from: "#f472b6", to: "#fb923c" });
    expect(resolveAccentColors("system")).toEqual({ from: "#f472b6", to: "#fb923c" });
  });

  it("returns colors that differ between light and dark", () => {
    const light = resolveAccentColors("light");
    const dark = resolveAccentColors("dark");
    expect(light.from).not.toBe(dark.from);
    expect(light.to).not.toBe(dark.to);
  });
});
```

- [ ] **Step 2: Run tests to verify the new ones fail**

Run: `npm test -- scroll-hero-scene`
Expected: FAIL — `scrollProgressToGalaxyOpacity` isn't exported yet (the other removed imports will also fail to resolve until Task 4 deletes them from the source file — that's expected at this point).

- [ ] **Step 3: Add the function to the source file (implementation happens fully in Task 4's rewrite)**

This step is intentionally deferred: Task 4 rewrites `scroll-hero-scene.tsx` wholesale (removing the old scroll-driven jellyfish code and adding this function together), since the two changes touch overlapping regions of the same file. Do not run the test suite as a gate here — proceed directly to Task 4, whose Step 4 is "run scroll-hero-scene tests to verify they pass," which covers this task's assertions too.

- [ ] **Step 4: Commit the test file change now, before Task 4's implementation**

```bash
git add src/components/marketing/scroll-hero-scene.test.tsx
git commit -m "test: replace scroll-driven jellyfish tests with galaxy fade-out test"
```

---

### Task 4: Rewrite `ScrollHeroScene` — remove the single hero jellyfish, add galaxy fade-out

**Files:**
- Modify: `src/components/marketing/scroll-hero-scene.tsx`

**Interfaces:**
- Consumes: `JellyfishSwarm`, `computeDrift`, `type Vector3Like` (exported from `jellyfish-swarm.tsx`); `resolveAccentColors` (from `accent-colors.ts`); `useCanvasFrameloop`.
- Produces: `scrollProgressToGalaxyOpacity` (used by Task 3's tests), `LoadingPlaceholder`, `IntroCameraDescent`, `ReducedMotionFallback`, `ScrollHeroScene` (now takes no props — `onPerfDecline` is removed).
- Removes: `Jellyfish`, `scrollProgressToRotation`, `scrollProgressToBurstScale`, `scrollProgressToRecedeScale`, `scrollProgressToExitOffset`, and all their supporting constants (`TENTACLE_COUNT`, `BREATH_*`, `BELL_*`, `JELLY_POSITION`, `EXIT_START_PROGRESS`, `EXIT_DISTANCE`, `BURST_POINTS`/`BURST_WIDTH`/`BURST_PEAK`, `RECEDE_POINTS`/`RECEDE_WIDTH`/`RECEDE_DIP`).

- [ ] **Step 1: Replace the full contents of `scroll-hero-scene.tsx`**

```typescript
"use client";

import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Environment, Html, Lightformer, Preload } from "@react-three/drei";
import { Bloom, EffectComposer } from "@react-three/postprocessing";
import type { MotionValue } from "framer-motion";
import { motion, useReducedMotion, useScroll, useSpring, useTransform } from "framer-motion";
import { useTheme } from "next-themes";
import { Suspense, useRef } from "react";
import type { Group, Mesh } from "three";
import { FEATURES } from "@/components/marketing/feature-grid";
import { BorderBeam } from "@/components/magicui/border-beam";
import { computeDrift, JellyfishSwarm, type Vector3Like } from "@/components/marketing/jellyfish-swarm";

// Moved to its own module so non-hero consumers (auth backdrop) don't pull
// this file's heavy import graph; re-exported here so existing imports and
// tests keep working unchanged.
export { resolveAccentColors } from "@/components/marketing/accent-colors";
import { resolveAccentColors } from "@/components/marketing/accent-colors";

/** Wireframe placeholder shown while the lit scene (materials/HDRI) is
    still loading — slowly turning so the load-in reads as the scene
    assembling, never a frozen frame. */
export function LoadingPlaceholder() {
  const { resolvedTheme } = useTheme();
  const { to } = resolveAccentColors(resolvedTheme);
  const meshRef = useRef<Mesh>(null);

  useFrame((_state, delta) => {
    if (!meshRef.current) return;
    meshRef.current.rotation.y += delta * 0.7;
  });

  return (
    <mesh ref={meshRef} rotation={[0.4, 0.6, 0]}>
      <icosahedronGeometry args={[1.4, 1]} />
      <meshBasicMaterial color={to} wireframe />
    </mesh>
  );
}

// Roughly where the tall feature-grid spacer (rendered by FeatureGrid)
// begins as a fraction of the whole document's scroll range -- the hero
// section above it is a fixed height, so this is a stable approximation.
const FEATURE_SECTION_START = 0.234;
// Fraction of each card's local scroll window over which it fades in/out.
const CARD_FADE_EDGE = 0.12;

/**
 * The [windowStart, windowStart + windowSize] scroll-progress slice a given
 * card fades in/out over: the remaining scroll range after sectionStart is
 * divided evenly among featureCount cards, one after another, so cards take
 * turns rather than sharing one window (as the old shared orbit revolution did).
 */
export function featureCardWindow(
  index: number,
  featureCount: number,
  sectionStart: number,
): { windowStart: number; windowSize: number } {
  const windowSize = (1 - sectionStart) / featureCount;
  return { windowStart: sectionStart + index * windowSize, windowSize };
}

// Fixed 3D anchor points for the 4 feature cards, spread across different
// angles/depths within the galaxy field -- cards need stable, designed-for-
// readability spots, not a position derived from any single pod.
const CARD_ANCHORS: Vector3Like[] = [
  { x: -4.5, y: 0.8, z: -1.5 },
  { x: 4.8, y: -0.6, z: -2.8 },
  { x: -3.6, y: -1.6, z: -4.2 },
  { x: 3.9, y: 1.3, z: -3.4 },
];
// Per-card phase offset so their idle bob (see computeDrift) doesn't sync.
const CARD_DRIFT_PHASES = [0, 1.7, 3.4, 5.1];
const CARD_DRIFT_SPEED = 0.25;
const CARD_DRIFT_RADIUS = 0.35;

/**
 * One feature card, rendered as a real object inside the 3D scene via drei's
 * `Html transform` (so it rotates/skews with the camera perspective like any
 * other mesh). Sits at a fixed anchor point with a small idle bob (reusing
 * JellyfishSwarm's computeDrift) so it reads as part of the galaxy field
 * rather than pasted on top, and fades in/out over its own scroll window.
 */
function FeatureOrbitCard3D({
  feature,
  anchor,
  driftPhase,
  windowStart,
  windowSize,
  scrollYProgress,
}: {
  feature: (typeof FEATURES)[number];
  anchor: Vector3Like;
  driftPhase: number;
  windowStart: number;
  windowSize: number;
  scrollYProgress: MotionValue<number>;
}) {
  const groupRef = useRef<Group>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const localT = useTransform(scrollYProgress, [windowStart, windowStart + windowSize], [0, 1], {
    clamp: true,
  });

  useFrame((state) => {
    if (!groupRef.current) return;
    const t = state.clock.elapsedTime;
    const drifted = computeDrift(anchor, t, driftPhase, CARD_DRIFT_SPEED, CARD_DRIFT_RADIUS);
    groupRef.current.position.set(drifted.x, drifted.y, drifted.z);

    const rawT = localT.get();
    if (contentRef.current) {
      const opacity =
        rawT < CARD_FADE_EDGE
          ? rawT / CARD_FADE_EDGE
          : rawT > 1 - CARD_FADE_EDGE
            ? (1 - rawT) / CARD_FADE_EDGE
            : 1;
      contentRef.current.style.opacity = String(opacity);
    }
  });

  return (
    <group ref={groupRef}>
      {/*
        occlude is intentionally omitted: "blending" reads the WebGL depth
        buffer to occlude the card behind scene geometry, but that read was
        clipping a rectangular chunk out of the old hero jellyfish (a depth-
        sort bug), producing a black void. Without occlusion the card just
        renders in DOM order on top, which its Z-position already sells well
        enough against the galaxy field.

        scale is 4x smaller than the card's actual CSS size (0.1 instead of
        0.4) while every CSS dimension below (width/padding/rounding/font
        sizes) is 4x larger than before -- the classic drei Html "scale-down"
        trick. Html renders the DOM at real CSS pixel density regardless of
        3D scale, so rendering 4x larger then shrinking via `scale` quadruples
        the effective pixel density of the text instead of stretching a
        small, blurry render.
      */}
      <Html transform scale={0.1} style={{ pointerEvents: "none" }}>
        {/* Theme-aware premium card: semantic tokens (bg-card/border-border/
            text-card-foreground) flip with light/dark automatically, an
            accent-gradient bar + soft corner glow tie it to the brand, and
            the background stays a SOLID tint -- no backdrop-blur, which
            breaks the WebGL depth buffer inside Html transform. */}
        <div
          ref={contentRef}
          className="relative w-320 overflow-hidden rounded-[3rem] border border-border bg-card/95 p-28 text-left antialiased transform-gpu will-change-transform shadow-[0_20px_40px_rgba(0,0,0,0.35)]"
        >
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_18%_0%,var(--color-accent-glow),transparent_55%)]"
          />
          <div className="relative mb-8 h-2 w-28 rounded-full bg-accent-gradient" />
          <h2 className="relative text-7xl font-semibold text-card-foreground">{feature.title}</h2>
          <p className="relative mt-8 text-[56px] text-muted-foreground">{feature.body}</p>
          <BorderBeam />
        </div>
      </Html>
    </group>
  );
}

/**
 * All four feature cards, each fixed to its own point in the galaxy field
 * and given a sequential slice of the remaining scroll range to fade in and
 * back out over, one after another as the user scrolls through the section.
 */
function FeatureOrbitCards({ scrollYProgress }: { scrollYProgress: MotionValue<number> }) {
  return (
    <>
      {FEATURES.map((feature, index) => {
        const { windowStart, windowSize } = featureCardWindow(index, FEATURES.length, FEATURE_SECTION_START);
        return (
          <FeatureOrbitCard3D
            key={feature.title}
            feature={feature}
            anchor={CARD_ANCHORS[index]}
            driftPhase={CARD_DRIFT_PHASES[index]}
            windowStart={windowStart}
            windowSize={windowSize}
            scrollYProgress={scrollYProgress}
          />
        );
      })}
    </>
  );
}

/** One-shot mount animation: camera eases down from an aerial view into its resting position. */
export function IntroCameraDescent() {
  const { camera } = useThree();
  const startTime = useRef<number | null>(null);
  const START_POSITION: [number, number, number] = [0, 8, 11];
  const REST_POSITION: [number, number, number] = [0, 0, 5.5];
  // Was 4800ms: long enough that a user who starts scrolling right after
  // load (the common case) fights the still-moving camera against
  // scroll-driven motion for several seconds, reading as glitchy/janky on
  // reload. Settling faster shrinks that overlap window.
  const DURATION_MS = 2200;

  useFrame((state) => {
    if (startTime.current === null) {
      startTime.current = state.clock.elapsedTime * 1000;
      camera.position.set(...START_POSITION);
    }
    const elapsed = state.clock.elapsedTime * 1000 - startTime.current;
    const t = Math.min(elapsed / DURATION_MS, 1);
    // ease-out cubic: fast descent that settles smoothly, not linear
    const eased = 1 - Math.pow(1 - t, 3);
    camera.position.set(
      START_POSITION[0] + (REST_POSITION[0] - START_POSITION[0]) * eased,
      START_POSITION[1] + (REST_POSITION[1] - START_POSITION[1]) * eased,
      START_POSITION[2] + (REST_POSITION[2] - START_POSITION[2]) * eased,
    );
    camera.lookAt(0, 0, 0);
  });

  return null;
}

/** Looping video fallback for prefers-reduced-motion / no-WebGL visitors. */
export function ReducedMotionFallback() {
  return (
    <video
      aria-hidden="true"
      autoPlay
      loop
      muted
      playsInline
      className="fixed inset-0 -z-10 h-full w-full object-cover opacity-60"
    >
      <source src="/hero-blob-fallback.mp4" type="video/mp4" />
    </video>
  );
}

// Past this fraction of scroll the whole galaxy fades out, leaving the
// closing CTA alone on a clean stage -- replaces the old single-jellyfish
// "dart offscreen" exit now that there's no single hero instance to dart.
const GALAXY_FADE_START = 0.88;

export function scrollProgressToGalaxyOpacity(progress: number): number {
  if (progress <= GALAXY_FADE_START) return 1;
  const t = Math.min((progress - GALAXY_FADE_START) / (1 - GALAXY_FADE_START), 1);
  return 1 - t;
}

import { useCanvasFrameloop } from "@/components/marketing/use-canvas-frameloop";

export function ScrollHeroScene() {
  const { scrollYProgress } = useScroll();
  // The single biggest smoothness fix: mouse wheels (and trackpad flicks at
  // the end of their momentum) deliver scroll position in discrete jumps,
  // so anything bound 1:1 to raw scrollYProgress visibly "steps" no matter
  // how fast the GPU is. This spring re-times those jumps into a continuous
  // curve -- every scroll-driven animation (card fade windows, the closing
  // galaxy fade-out) reads the sprung value and glides between wheel ticks
  // instead of teleporting.
  const smoothScrollProgress = useSpring(scrollYProgress, {
    stiffness: 100,
    damping: 30,
    restDelta: 0.0001,
  });
  const galaxyOpacity = useTransform(smoothScrollProgress, (v) => scrollProgressToGalaxyOpacity(v));
  const prefersReducedMotion = useReducedMotion();
  const { resolvedTheme } = useTheme();
  const { from, to } = resolveAccentColors(resolvedTheme);
  const frameloop = useCanvasFrameloop();

  if (prefersReducedMotion) {
    return <ReducedMotionFallback />;
  }

  return (
    // The whole canvas fades in on mount so nothing in the scene "pops"
    // into existence -- any late asset swap happens behind the fade. The
    // inner div layers a second, scroll-driven fade-OUT on top as the user
    // nears the closing CTA (see scrollProgressToGalaxyOpacity).
    <motion.div
      aria-hidden="true"
      className="fixed inset-0 -z-10"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 1.6, ease: "easeOut" }}
    >
      <motion.div style={{ opacity: galaxyOpacity, height: "100%" }}>
        {/* dpr capped at 2, not the OS-reported device pixel ratio (up to 3 on
            high-DPI phones/laptops) -- 2x is the established perceptual
            ceiling: past it, extra resolution is imperceptible at normal
            viewing distance while fragment-shader cost still scales with the
            *square* of dpr. This is now the only hero tier -- there is no
            separate low-power scene to swap to -- so `isLowPower` is passed
            as `true` to JellyfishSwarm unconditionally, keeping material
            settings at the cheap end (no clearcoat, no DoubleSide) for every
            device rather than tuning for high-end first. antialias is off
            because EffectComposer below renders through its own offscreen
            buffers, making the canvas's built-in MSAA pure waste;
            high-performance requests the discrete GPU on dual-GPU laptops. */}
        <Canvas
          camera={{ position: [0, 8, 11] }}
          dpr={[1, 2]}
          frameloop={frameloop}
          gl={{ antialias: false, powerPreference: "high-performance" }}
        >
          <IntroCameraDescent />
          {/* Kept dim on purpose: the jellyfish field below should mostly read
              as dark silhouettes, lighting up only near the cursor's point
              light (see JellyfishSwarm). */}
          <ambientLight intensity={0.15} />
          <pointLight position={[5, 5, 5]} intensity={0.35} color={to} />
          <pointLight position={[-5, -3, 2]} intensity={0.25} color={from} />
          <Suspense fallback={<LoadingPlaceholder />}>
            <JellyfishSwarm accentFrom={from} accentTo={to} isLowPower layout="galaxy" />
            <FeatureOrbitCards scrollYProgress={smoothScrollProgress} />
            {/* Environment generated LOCALLY from light panels instead of
                preset="city": the preset downloads an HDRI from a CDN at load
                time, and a slow or cold fetch left the whole scene stuck on
                the wireframe placeholder after a refresh. Lightformers cost
                one tiny offscreen render at startup, need zero network, and
                tint reflections in the theme's own accents. */}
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
              bloom, giving a deep-sea aesthetic without washing out the
              feature cards. multisampling=0 disables the composer's default
              8x MSAA offscreen buffers -- with tiny swarm dots and mipmap-
              blurred bloom, 8x MSAA is nearly invisible but far from free. */}
          <EffectComposer multisampling={0}>
            <Bloom intensity={0.95} luminanceThreshold={0.18} luminanceSmoothing={0.3} mipmapBlur />
          </EffectComposer>
        </Canvas>
      </motion.div>
    </motion.div>
  );
}
```

- [ ] **Step 2: Run the scroll-hero-scene tests (from Task 3) to verify they now pass**

Run: `npm test -- scroll-hero-scene`
Expected: PASS.

- [ ] **Step 3: Typecheck**

Run: `npx tsc --noEmit`
Expected: no errors. This will surface any remaining consumers of the removed exports (`Jellyfish`, `scrollProgressToRotation`, etc.) — at this point in the plan, `low-power-hero-scene.tsx` (Task 7 deletes it) is the only such consumer, so a typecheck failure pointing there is expected until Task 7 runs; if it points anywhere else, stop and investigate before continuing.

- [ ] **Step 4: Commit**

```bash
git add src/components/marketing/scroll-hero-scene.tsx
git commit -m "feat: replace scroll-driven hero jellyfish with the galaxy swarm field"
```

---

### Task 5: Remove device tiering from `MarketingPage`

**Files:**
- Modify: `src/components/marketing/marketing-page.tsx`
- Modify: `src/components/marketing/marketing-page.test.tsx`

**Interfaces:**
- Consumes: `ScrollHeroScene` (no props now), `FeatureGrid`, `FinalCta`, `MarketingNav`, `Spotlight`, `ArchitectureReveal`, `AnimatedGradientText`.
- Removes: the `useIsLowPowerDevice`/`forcedLowPower`/`useStaticTier` branch, and the `LowPowerHeroScene`/`LowPowerFeatureGrid` imports.

- [ ] **Step 1: Replace `marketing-page.tsx`**

```typescript
"use client";

import { Spotlight } from "@/components/aceternity/spotlight";
import { AnimatedGradientText } from "@/components/magicui/animated-gradient-text";
import { ArchitectureReveal } from "@/components/marketing/architecture-reveal";
import { FeatureGrid } from "@/components/marketing/feature-grid";
import { FinalCta } from "@/components/marketing/final-cta";
import { MarketingNav } from "@/components/marketing/marketing-nav";
import { ScrollHeroScene } from "@/components/marketing/scroll-hero-scene";

export default function MarketingPage() {
  return (
    <div className="relative min-h-screen overflow-hidden">
      <ScrollHeroScene />
      <Spotlight className="left-1/2 top-[-10rem] -translate-x-1/2" />
      <MarketingNav />
      <main className="mx-auto flex min-h-[220vh] max-w-4xl flex-col items-center px-6 pb-32 pt-4 text-center">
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
        <FeatureGrid />
        <FinalCta />
      </main>
    </div>
  );
}
```

- [ ] **Step 2: Replace `marketing-page.test.tsx`**

```typescript
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import MarketingPage from "./marketing-page";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock("@/components/marketing/scroll-hero-scene", () => ({
  ScrollHeroScene: () => <div data-testid="scroll-hero-scene" />,
}));

describe("MarketingPage", () => {
  it("renders the hero scene and the feature-grid scroll spacer for every device", () => {
    const { container } = render(<MarketingPage />);
    expect(screen.getByTestId("scroll-hero-scene")).toBeInTheDocument();
    const spacer = container.querySelector('[style*="720vh"]');
    expect(spacer).not.toBeNull();
  });

  it("renders the hero heading", () => {
    render(<MarketingPage />);
    expect(screen.getByRole("heading", { name: /Study smarter with/ })).toBeInTheDocument();
  });
});
```

- [ ] **Step 3: Run the tests**

Run: `npm test -- marketing-page`
Expected: PASS.

- [ ] **Step 4: Typecheck**

Run: `npx tsc --noEmit`
Expected: still only the expected `low-power-hero-scene.tsx`-related errors from Task 4 (resolved next in Task 7).

- [ ] **Step 5: Commit**

```bash
git add src/components/marketing/marketing-page.tsx src/components/marketing/marketing-page.test.tsx
git commit -m "feat: remove low-power/capable device tier split from MarketingPage"
```

---

### Task 6: Fix now-stale comments left by the tier removal

**Files:**
- Modify: `src/components/marketing/use-low-power-device.ts`
- Modify: `src/components/marketing/reveal-variants.ts`

**Interfaces:** none (comment-only changes; no behavior change).

- [ ] **Step 1: Update `use-low-power-device.ts`'s doc comment**

Replace the JSDoc block above `export function useIsLowPowerDevice()` with:

```typescript
/**
 * Coarse device-tier check: narrow (phone-width) viewports and machines
 * reporting few logical cores are flagged as low-power. The marketing hero
 * no longer branches on this -- it renders one galaxy scene, tuned to the
 * cheaper end of its settings, for every device. The auth screens'
 * background swarm (see AuthBackdrop) is the remaining consumer: it still
 * drops pricier material settings (clearcoat, DoubleSide) on weaker devices.
 *
 * Lives in its own module so that one remaining consumer doesn't pull in
 * the marketing hero's heavier module graph just for this one boolean.
 */
```

(Function body is unchanged.)

- [ ] **Step 2: Update `reveal-variants.ts`'s doc comment**

Replace the JSDoc block above `export const revealContainer` with:

```typescript
/**
 * Shared "rises into view" stagger pair for whileInView sections: a
 * container that staggers its children in, and an item that lifts + scales
 * + dissolves from blur. Used by FinalCta's closing-beat animation.
 */
```

- [ ] **Step 3: Run the affected tests**

Run: `npm test -- final-cta use-low-power-device`
Expected: PASS (comment-only changes; behavior unaffected). Note: `use-low-power-device.ts` has no dedicated test file — this run confirms nothing else regressed.

- [ ] **Step 4: Commit**

```bash
git add src/components/marketing/use-low-power-device.ts src/components/marketing/reveal-variants.ts
git commit -m "docs: fix comments left stale by the low-power tier removal"
```

---

### Task 7: Delete the low-power tier components

**Files:**
- Delete: `src/components/marketing/low-power-hero-scene.tsx`
- Delete: `src/components/marketing/low-power-feature-grid.tsx`
- Delete: `src/components/marketing/low-power-feature-grid.test.tsx`

**Interfaces:** none — nothing else imports these after Task 5.

- [ ] **Step 1: Confirm nothing else references them**

Run: `grep -rl "low-power-hero-scene\|low-power-feature-grid\|LowPowerHeroScene\|LowPowerFeatureGrid" src`
Expected: only the three files being deleted in this task appear.

- [ ] **Step 2: Delete the files**

```bash
git rm src/components/marketing/low-power-hero-scene.tsx src/components/marketing/low-power-feature-grid.tsx src/components/marketing/low-power-feature-grid.test.tsx
```

- [ ] **Step 3: Typecheck and run the full test suite**

Run: `npx tsc --noEmit && npm test`
Expected: both pass cleanly, with no leftover references anywhere in the codebase.

- [ ] **Step 4: Commit**

```bash
git commit -m "chore: delete the low-power hero scene and feature grid (tier removed)"
```

---

### Task 8: Manual verification in the browser (Playwright MCP)

**Files:** none — verification only, no code changes expected. If tuning is needed (card anchor positions, galaxy density/brightness constants), make small numeric adjustments directly in `scroll-hero-scene.tsx` / `jellyfish-swarm.tsx` and re-verify; do not change structure.

- [ ] **Step 1: Start the dev server**

Run: `npm run dev` (background)

- [ ] **Step 2: Load the marketing page and check the galaxy field**

Use the Playwright MCP tools (navigate to `http://localhost:3000/`, take a snapshot/screenshot) to confirm:
- A spiral-like field of small jellyfish renders behind the hero copy, denser/brighter toward the center, sparser/dimmer at the edges — no single large "hero" jellyfish.
- Moving the mouse over the canvas visibly repels nearby jellyfish and a point light follows the cursor (same feel as the pre-existing background swarm).

- [ ] **Step 3: Check scroll behavior**

Scroll down the page in increments (via Playwright's scroll/evaluate) and confirm:
- Each of the 4 feature cards fades in, stays legible, then fades out as its own scroll slice passes, without any orbiting motion.
- Approaching the end of the scroll range, the entire galaxy visibly dims/fades out, leaving the final CTA on a clean background.

- [ ] **Step 4: Check narrow-viewport and reduced-motion behavior**

Resize the Playwright viewport to a phone width (e.g. 390x844) and reload — confirm the same galaxy scene renders (no separate mobile fallback). Then emulate `prefers-reduced-motion: reduce` and reload — confirm the looping video fallback shows instead of the WebGL scene.

- [ ] **Step 5: Spot-check the auth backdrop is unchanged**

Navigate to `/sign-in`, confirm the background still shows the original diagonal river-style swarm (not the galaxy), verifying `auth-backdrop.tsx`'s untouched `layout="river"` default.

- [ ] **Step 6: Fix anything visually broken, then re-run Steps 2–5**

If any check in Steps 2–5 fails, make the minimal fix and repeat until all pass. Do not proceed to Task 9 until this task is clean.

---

### Task 9: Final full verification and restore `docs-stay-local`

**Files:**
- Modify (untrack, not delete): `docs/superpowers/specs/2026-07-22-jellyfish-galaxy-hero-design.md`, `docs/superpowers/plans/2026-07-22-jellyfish-galaxy-hero.md`

- [ ] **Step 1: Run the full check**

Run: `npm run lint && npx tsc --noEmit && npm test`
Expected: all pass.

- [ ] **Step 2: Confirm with the user that the feature is accepted**

Only proceed to Step 3 once the user has reviewed the working feature (Task 8) and confirmed it's done — this mirrors the prior `low-power-static-hero` feature's own untrack-at-the-end pattern and should not happen prematurely.

- [ ] **Step 3: Untrack the spec and plan docs**

```bash
git rm --cached docs/superpowers/specs/2026-07-22-jellyfish-galaxy-hero-design.md docs/superpowers/plans/2026-07-22-jellyfish-galaxy-hero.md
git commit -m "chore: untrack this feature's spec/plan docs, restoring docs-stay-local"
```

(Files remain on disk, gitignored by the existing `docs/` rule — only removed from git tracking, matching commit `5947c7e`'s precedent.)
