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
import { ShootingJellyfish } from "@/components/marketing/shooting-jellyfish";

// Moved to its own module so non-hero consumers (auth backdrop) don't pull
// this file's heavy import graph; re-exported here so existing imports and
// tests keep working unchanged.
export { resolveAccentColors } from "@/components/marketing/accent-colors";
import { resolveAccentColors, resolveJellyPalette } from "@/components/marketing/accent-colors";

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

// Fixed 3D anchor points for the 4 feature cards, spread across the field
// but kept at a shallow, near-camera depth (small |z|): drei's `Html
// transform` shrinks with distance, so parking cards deep in the galaxy
// (the earlier far-back anchors) rendered their text microscopically. These
// near-plane spots keep the copy crisp and readable while still letting the
// jellyfish drift in front of and behind them.
const CARD_ANCHORS: Vector3Like[] = [
  { x: -3.1, y: 1.3, z: 0.4 },
  { x: 3.3, y: -0.5, z: 0.1 },
  { x: -2.9, y: -1.7, z: -0.4 },
  { x: 3.0, y: 1.6, z: -0.2 },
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
  const jellyPalette = resolveJellyPalette(resolvedTheme);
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
      transition={{ duration: 0.5, ease: "easeOut" }}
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
            high-performance requests the discrete GPU on dual-GPU laptops.
            The camera starts at its resting position -- no aerial descent --
            so the field is fully framed on the very first frame and the page
            reads as fast-loading rather than playing a ~2s intro. */}
        <Canvas
          camera={{ position: [0, 0, 5.5] }}
          dpr={[1, 2]}
          frameloop={frameloop}
          gl={{ antialias: false, powerPreference: "high-performance" }}
        >
          {/* Bright, WHITE ambient so every galaxy bell shows its own true
              palette colour (the bells are diffuse-coloured via instanceColor,
              not emissive) instead of reading as dark silhouettes. Warm/cool
              accent point lights add depth on top without tinting the base
              colours away. */}
          <ambientLight intensity={1.1} />
          <pointLight position={[5, 5, 5]} intensity={0.5} color={to} />
          <pointLight position={[-5, -3, 2]} intensity={0.4} color={from} />
          <Suspense fallback={null}>
            <JellyfishSwarm accentFrom={from} accentTo={to} isLowPower layout="galaxy" palette={jellyPalette} />
            <ShootingJellyfish accentFrom={from} accentTo={to} palette={jellyPalette} />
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
