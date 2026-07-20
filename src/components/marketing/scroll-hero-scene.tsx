"use client";

import { Canvas, useFrame, useThree } from "@react-three/fiber";
import {
  Cylinder,
  Environment,
  Float,
  Html,
  Lightformer,
  MeshTransmissionMaterial,
  PerformanceMonitor,
  Preload,
  Sphere,
} from "@react-three/drei";
import { Bloom, EffectComposer } from "@react-three/postprocessing";
import type { MotionValue } from "framer-motion";
import { motion, useReducedMotion, useScroll, useSpring, useTransform } from "framer-motion";
import { useTheme } from "next-themes";
import { Suspense, useEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import type { Group, Mesh } from "three";
import { FEATURES } from "@/components/marketing/feature-grid";
import { BorderBeam } from "@/components/magicui/border-beam";
import { JellyfishSwarm } from "@/components/marketing/jellyfish-swarm";

const TENTACLE_COUNT = 8;
// Subtle breathing/swimming pulse layered onto the jellyfish's scroll-driven scale.
const BREATH_SPEED = 0.8;
const BREATH_AMPLITUDE = 0.04;
// Propulsion stroke: real jellyfish swim by contracting the bell, so the
// bell rhythmically squashes (wider + flatter) and recovers (taller +
// narrower), deliberately off-phase from BREATH_SPEED so the two cycles
// never lock into one mechanical loop. The tentacles stretch in the same
// rhythm, trailing the stroke like they're being pulled through water.
const BELL_PULSE_SPEED = 1.4;
const BELL_PULSE_SQUASH = 0.06;
const BELL_PULSE_WIDEN = 0.05;
const BELL_BASE_SQUASH = 0.62;
const TENTACLE_STRETCH = 0.1;

export function scrollProgressToRotation(progress: number): number {
  return progress * Math.PI * 2;
}

const BURST_POINTS = [0.33, 0.66];
const BURST_WIDTH = 0.06;
const BURST_PEAK = 1.08;

export function scrollProgressToBurstScale(progress: number): number {
  let scale = 1;
  for (const point of BURST_POINTS) {
    const distance = Math.abs(progress - point);
    if (distance < BURST_WIDTH) {
      const falloff = 1 - distance / BURST_WIDTH;
      scale = Math.max(scale, 1 + (BURST_PEAK - 1) * falloff);
    }
  }
  return scale;
}

// Roughly where each feature-card handoff falls across the whole page's
// scroll range (the marketing page is dominated by the tall FeatureGrid
// section, so its four card-to-card boundaries land at these approximate
// fractions of total document scroll).
const RECEDE_POINTS = [0.35, 0.55, 0.75, 0.95];
const RECEDE_WIDTH = 0.05;
const RECEDE_DIP = 0.82;

/**
 * The jellyfish recedes (scales down slightly) right as one feature card
 * finishes fading out and the next begins, giving a brief "stepping back"
 * beat between cards rather than staying a constant size throughout.
 */
export function scrollProgressToRecedeScale(progress: number): number {
  let scale = 1;
  for (const point of RECEDE_POINTS) {
    const distance = Math.abs(progress - point);
    if (distance < RECEDE_WIDTH) {
      const falloff = 1 - distance / RECEDE_WIDTH;
      scale = Math.min(scale, 1 - (1 - RECEDE_DIP) * falloff);
    }
  }
  return scale;
}

// Where the jellyfish rests: nudged down, right, and back from the origin
// so the hero headline/subhead/CTA keep clear air instead of overlapping it.
const JELLY_POSITION = { x: 0.2, y: -0.55, z: -1.5 } as const;
// The finale beat: past this fraction of total scroll the jellyfish darts
// up and off screen with an ease-in cubic (slow start, fast exit), leaving
// the closing CTA alone on a clean stage.
const EXIT_START_PROGRESS = 0.88;
const EXIT_DISTANCE = 11;

export function scrollProgressToExitOffset(progress: number): number {
  if (progress <= EXIT_START_PROGRESS) return 0;
  const t = Math.min((progress - EXIT_START_PROGRESS) / (1 - EXIT_START_PROGRESS), 1);
  return t * t * t * EXIT_DISTANCE;
}

// Moved to its own module so non-hero consumers (auth backdrop) don't pull
// this file's heavy import graph; re-exported here so existing imports and
// tests keep working unchanged.
export { resolveAccentColors } from "@/components/marketing/accent-colors";
import { resolveAccentColors } from "@/components/marketing/accent-colors";

/** Wireframe placeholder shown while the lit scene (materials/HDRI) is
    still loading — slowly turning so the load-in reads as the scene
    assembling, never a frozen frame. */
function LoadingPlaceholder() {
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

function Jellyfish({
  scrollYProgress,
  pointer,
  isLowPower,
}: {
  scrollYProgress: import("framer-motion").MotionValue<number>;
  pointer: RefObject<{ x: number; y: number }>;
  isLowPower: boolean;
}) {
  const { resolvedTheme } = useTheme();
  const { from, to } = resolveAccentColors(resolvedTheme);
  const groupRef = useRef<Group>(null);
  const bellRef = useRef<Mesh>(null);
  const tentacleRefs = useRef<(Mesh | null)[]>([]);
  const rotation = useTransform(scrollYProgress, [0, 1], [0, scrollProgressToRotation(1)]);
  const burstScale = useTransform(scrollYProgress, (v) => scrollProgressToBurstScale(v));
  const recedeScale = useTransform(scrollYProgress, (v) => scrollProgressToRecedeScale(v));

  useFrame((state, delta) => {
    if (!groupRef.current) return;
    // Rest pose plus the finale exit: darts upward off-screen as the scroll
    // reaches the closing CTA (see scrollProgressToExitOffset).
    groupRef.current.position.set(
      JELLY_POSITION.x,
      JELLY_POSITION.y + scrollProgressToExitOffset(scrollYProgress.get()),
      JELLY_POSITION.z,
    );
    groupRef.current.rotation.y = rotation.get();
    groupRef.current.rotation.x = rotation.get() * 0.15;
    // Cursor-reactive tilt: ease current tilt toward pointer position each frame.
    const targetTiltX = pointer.current.y * 0.25;
    const targetTiltZ = -pointer.current.x * 0.25;
    groupRef.current.rotation.x += (targetTiltX - groupRef.current.rotation.x) * Math.min(delta * 4, 1);
    groupRef.current.rotation.z += (targetTiltZ - groupRef.current.rotation.z) * Math.min(delta * 4, 1);
    const t = state.clock.elapsedTime;
    // Slow, subtle pulsing scale on top of the scroll-driven burst/recede
    // scale, so the jellyfish reads as physically breathing/swimming rather
    // than perfectly rigid.
    const breathing = 1 + Math.sin(t * BREATH_SPEED) * BREATH_AMPLITUDE;
    const scale = burstScale.get() * recedeScale.get() * breathing;
    groupRef.current.scale.setScalar(scale);

    // Propulsion stroke: alternate wider+flatter / narrower+taller on the
    // bell so it reads as physically pushing water, not just floating.
    const stroke = Math.sin(t * BELL_PULSE_SPEED);
    if (bellRef.current) {
      bellRef.current.scale.set(
        1 + stroke * BELL_PULSE_WIDEN,
        BELL_BASE_SQUASH - stroke * BELL_PULSE_SQUASH,
        1 + stroke * BELL_PULSE_WIDEN,
      );
    }

    tentacleRefs.current.forEach((tentacle, i) => {
      if (!tentacle) return;
      tentacle.rotation.x = Math.sin(t * 1.6 + i) * 0.18;
      tentacle.rotation.z = Math.cos(t * 1.3 + i * 0.7) * 0.12;
      // Stretch in the stroke's rhythm (staggered per tentacle) so they
      // trail the bell's contraction like they're dragged through water.
      tentacle.scale.y = 1 + Math.sin(t * BELL_PULSE_SPEED + i * 0.4) * TENTACLE_STRETCH;
    });
  });

  const tentacleAngles = Array.from({ length: TENTACLE_COUNT }, (_, i) => (i / TENTACLE_COUNT) * Math.PI * 2);

  return (
    <group ref={groupRef}>
      {/* Float adds a gentle independent bob/rotate on top of the scroll-driven
          transform above, so the jellyfish never sits perfectly still. */}
      <Float speed={1.2} rotationIntensity={0.15} floatIntensity={0.6}>
        {/* Bell: a squashed dome rendered as premium translucent gel/glass.
            transmission=1 re-renders the ENTIRE scene into a private
            offscreen buffer every frame just to fake refraction -- by far
            the most expensive thing in this scene. Shrinking its
            resolution/samples (previously done here) still paid that whole-
            scene-re-render cost every frame, just at lower fidelity -- not
            enough on real low-power hardware (reported still janky on
            mobile). So low-power devices now skip transmission entirely and
            get a plain physical material that fakes the same translucent-gel
            look with opacity/clearcoat instead -- zero extra scene renders.
            Capable devices keep the real transmission look at 320/5 samples.
            The scale prop is only the first-paint pose -- useFrame overwrites
            it every frame with the propulsion stroke. */}
        <Sphere ref={bellRef} args={[1.4, 64, 64]} scale={[1, BELL_BASE_SQUASH, 1]} position={[0, 0.3, 0]}>
          {isLowPower ? (
            <meshPhysicalMaterial
              color={to}
              roughness={0.25}
              clearcoat={1}
              clearcoatRoughness={0.2}
              transparent
              opacity={0.75}
              emissive={from}
              emissiveIntensity={0.4}
            />
          ) : (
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
          )}
        </Sphere>
        {/* Trailing tentacles hanging from the bell's rim, each swaying independently */}
        {tentacleAngles.map((angle, i) => (
          <Cylinder
            key={angle}
            ref={(el) => {
              tentacleRefs.current[i] = el;
            }}
            args={[0.03, 0.015, 1.6, 8]}
            position={[Math.cos(angle) * 0.9, -0.75, Math.sin(angle) * 0.9]}
          >
            <meshStandardMaterial color={to} emissive={from} emissiveIntensity={0.25} transparent opacity={0.55} />
          </Cylinder>
        ))}
      </Float>
    </group>
  );
}

// Roughly where the tall feature-orbit spacer (rendered by FeatureGrid)
// begins as a fraction of the whole document's scroll range -- the hero
// section above it is a fixed height, so this is a stable approximation
// (same reasoning as RECEDE_POINTS above).
const FEATURE_SECTION_START = 0.234;
// Elliptical orbit: wide on the X-axis so cards swing far to either side, but
// shallow on the Z-axis so the front-most point stays well clear of the
// camera and the back-most point stays well clear of the jellyfish's bell.
const ORBIT_RADIUS_X = 6.5;
const ORBIT_RADIUS_Z = 1.8;
// Bound on how far a card tilts as it swings past the sides (see the
// per-frame tilt/flatten math in FeatureOrbitCard3D's useFrame).
const MAX_TILT_RADIANS = 0.6;
// Fraction of each card's local scroll window over which it fades in/out.
const CARD_FADE_EDGE = 0.12;

function easeInOut(t: number): number {
  return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
}

// How strongly the orbit decelerates around the front-facing midpoint (t = 0.5)
// so the card lingers there long enough to read before speeding up again.
const READING_PAUSE_STRENGTH = 0.65;

function orbitProgress(t: number): number {
  const eased = easeInOut(t);
  return eased - (READING_PAUSE_STRENGTH / (2 * Math.PI)) * Math.sin(2 * Math.PI * (eased - 0.5));
}

/**
 * One feature card, rendered as a real object inside the 3D scene via drei's
 * `Html transform` (so it rotates/skews with the camera perspective like any
 * other mesh, rather than sitting flat as a 2D overlay) and `occlude`
 * (blending mode), so the jellyfish mesh physically hides it while it's
 * behind -- true depth occlusion, not a manual z-index/backface hack.
 */
function FeatureOrbitCard3D({
  feature,
  phaseOffset,
  windowStart,
  windowSize,
  scrollYProgress,
}: {
  feature: (typeof FEATURES)[number];
  phaseOffset: number;
  windowStart: number;
  windowSize: number;
  scrollYProgress: MotionValue<number>;
}) {
  const groupRef = useRef<Group>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const localT = useTransform(scrollYProgress, [windowStart, windowStart + windowSize], [0, 1], {
    clamp: true,
  });

  useFrame(() => {
    if (!groupRef.current) return;
    const rawT = localT.get();
    // orbitProgress reshapes linear scroll into eased motion that also slows
    // to a near-standstill around the front-facing midpoint (t = 0.5), giving
    // the user time to read whichever card is up front before speeding back up.
    const t = orbitProgress(rawT);
    // All 4 cards share the same underlying revolution, each offset by 90
    // degrees (index * PI/2) so as one swings around the back, the next is
    // already coming in from the right -- a continuous 4-card carousel
    // rather than one card looping alone.
    const angle = Math.PI + t * Math.PI * 2 + phaseOffset;
    groupRef.current.position.x = Math.sin(angle) * ORBIT_RADIUS_X;
    groupRef.current.position.z = Math.cos(angle) * ORBIT_RADIUS_Z;
    groupRef.current.position.y = -0.4;

    // Tilt the card as it swings past the sides (bounded well short of a full
    // 90-degree edge-on turn, which would make it disappear to a sliver from
    // the camera's view), then blend that tilt back to fully flat (0) as it
    // nears the front of the orbit for maximum readability.
    const frontCloseness = Math.max(0, Math.cos(angle));
    groupRef.current.rotation.y = Math.sin(angle) * MAX_TILT_RADIANS * (1 - frontCloseness);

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
        buffer to occlude the card behind the jellyfish, but that read was
        clipping a rectangular chunk out of the jellyfish mesh (a depth-sort
        bug), producing a black void. Without occlusion the card just renders
        in DOM order on top, which the group's own Z-position/rotation
        already sells well enough.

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
 * All four feature cards as a single carousel: they share the same scroll
 * window and revolution, each spaced 90 degrees apart (see phaseOffset in
 * FeatureOrbitCard3D) so they orbit the jellyfish together rather than
 * taking turns in separate scroll slices.
 */
function FeatureOrbitCards({ scrollYProgress }: { scrollYProgress: MotionValue<number> }) {
  const windowSize = 1 - FEATURE_SECTION_START;

  return (
    <>
      {FEATURES.map((feature, index) => (
        <FeatureOrbitCard3D
          key={feature.title}
          feature={feature}
          phaseOffset={index * (Math.PI / 2)}
          windowStart={FEATURE_SECTION_START}
          windowSize={windowSize}
          scrollYProgress={scrollYProgress}
        />
      ))}
    </>
  );
}

/** One-shot mount animation: camera eases down from an aerial view into its resting position. */
function IntroCameraDescent() {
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
function ReducedMotionFallback() {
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

// Coarse device-tier check: narrow (phone-width) viewports and machines
// reporting few logical cores get the lighter quality tier immediately, on
// the very first frame -- before anything has had a chance to actually run
// slow. This is deliberately cheap and imperfect: it catches phones and old
// hardware, but a normal-width laptop with an integrated (non-dedicated)
// GPU and a modern multi-core CPU sails straight through it, since neither
// signal says anything about GPU capability. That gap is covered separately
// by the runtime PerformanceMonitor in ScrollHeroScene below, which reacts
// to actually-measured frame time instead of guessing from static specs.
function useIsLowPowerDevice(): boolean {
  const [isLowPower, setIsLowPower] = useState(false);
  useEffect(() => {
    const query = window.matchMedia("(max-width: 767px)");
    const cores = navigator.hardwareConcurrency ?? 8;
    const update = () => setIsLowPower(query.matches || cores <= 4);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return isLowPower;
}

export function ScrollHeroScene() {
  const { scrollYProgress } = useScroll();
  const isStaticLowPower = useIsLowPowerDevice();
  // Runtime fallback for hardware the static check above can't see coming
  // (typically an integrated-GPU laptop): flipped permanently once actual
  // measured frame time drops and stays low -- see the PerformanceMonitor
  // element inside the Canvas below. One-way on purpose (no onIncline
  // handler): re-upgrading mid-scroll would swap the bell material and
  // toggle Bloom back on, which is its own visible pop -- worse than just
  // staying at the lighter tier for the rest of the session once it's
  // confirmed this device struggles.
  const [isPerfLowPower, setIsPerfLowPower] = useState(false);
  const isLowPower = isStaticLowPower || isPerfLowPower;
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
  // This scene is a fixed, full-viewport background behind the entire page,
  // not a section that scrolls out of view -- there's no "off-screen" state
  // from scrolling alone to pause for. Instead the frameloop fully stops
  // ("never") in the two cases where rendering is pure waste or actively
  // harmful: the browser tab is hidden, or the theme-toggle wave view
  // transition is running (see ThemeToggle -- the wave visibly stutters if
  // WebGL keeps competing with it for GPU/main-thread time, and a frozen
  // last frame is imperceptible for the 0.6s wipe).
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
      {/* dpr is NOT a flat bump: every shader in the scene pays for it, so a
          uniform high value (2x) that reads crisp on a desktop GPU was
          measurably laggier on phones -- exactly what was reported. Low-power
          devices cap at 1.25 (a modest step over the original 1.5... down,
          prioritizing smoothness over sharpness where GPU headroom is
          scarce); capable devices get 1.75. Neither goes past 2, since every
          pixel past that is fragment-shader cost with little visible
          benefit. antialias is off because EffectComposer below renders
          through its own offscreen buffers, making the canvas's built-in MSAA
          pure waste; high-performance requests the discrete GPU on dual-GPU
          laptops. */}
      <Canvas
        camera={{ position: [0, 8, 11] }}
        dpr={isLowPower ? [1, 1.25] : [1, 1.75]}
        frameloop={isTabVisible && !isThemeWaving ? "always" : "never"}
        gl={{ antialias: false, powerPreference: "high-performance" }}
      >
        {/* Watches actually-measured frame time (not device specs) and
            fires onDecline if it stays below the lower bound for most of a
            rolling ~2.5s window (default iterations=10 @ ms=250,
            threshold=0.75) -- this is what catches integrated-GPU laptops
            the static check misses. Bounds are set low (24fps floor, not
            drei's 40/60 default) deliberately: this scene's own transient
            heavy frames (the swarm's burst window, the intro camera
            descent) shouldn't be mistaken for sustained struggle and
            trigger a permanent downgrade on hardware that's actually fine.
            Skipped once already low-power -- nothing left to downgrade to. */}
        {!isLowPower && (
          <PerformanceMonitor bounds={() => [24, 60]} onDecline={() => setIsPerfLowPower(true)} />
        )}
        <IntroCameraDescent />
        {/* Kept dim on purpose: the jellyfish swarm below should mostly read
            as dark silhouettes, lighting up only near the cursor's point
            light (see JellyfishSwarm). The main jellyfish stays visible via
            its own MeshTransmissionMaterial emissive glow. */}
        <ambientLight intensity={0.15} />
        <pointLight position={[5, 5, 5]} intensity={0.35} color={to} />
        <pointLight position={[-5, -3, 2]} intensity={0.25} color={from} />
        <Suspense fallback={<LoadingPlaceholder />}>
          <Jellyfish scrollYProgress={smoothScrollProgress} pointer={pointer} isLowPower={isLowPower} />
          <JellyfishSwarm accentFrom={from} accentTo={to} isLowPower={isLowPower} />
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
            blurred bloom, 8x MSAA is nearly invisible but far from free.
            EffectComposer itself renders the whole scene into its own
            offscreen buffer before compositing Bloom on top -- on low-power
            devices (mobile, reported still janky even after the transmission
            fix above) that whole extra pass is skipped: the emissive
            materials still read as glowing on their own, just without the
            soft blur halo. */}
        {!isLowPower && (
          <EffectComposer multisampling={0}>
            <Bloom intensity={0.95} luminanceThreshold={0.18} luminanceSmoothing={0.3} mipmapBlur />
          </EffectComposer>
        )}
      </Canvas>
    </motion.div>
  );
}
