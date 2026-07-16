"use client";

import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Cylinder, Environment, Float, Html, MeshTransmissionMaterial, Sphere } from "@react-three/drei";
import { Bloom, EffectComposer } from "@react-three/postprocessing";
import type { MotionValue } from "framer-motion";
import { useReducedMotion, useScroll, useTransform } from "framer-motion";
import { useTheme } from "next-themes";
import { Suspense, useEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import { MathUtils } from "three";
import type { Group, Mesh } from "three";
import { FEATURES } from "@/components/marketing/feature-grid";
import { BorderBeam } from "@/components/magicui/border-beam";
import { JellyfishSwarm } from "@/components/marketing/jellyfish-swarm";

const TENTACLE_COUNT = 8;
// Subtle breathing/swimming pulse layered onto the jellyfish's scroll-driven scale.
const BREATH_SPEED = 0.8;
const BREATH_AMPLITUDE = 0.04;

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

/** Accent gradient hexes mirroring `--accent-from`/`--accent-to` in globals.css for each theme. */
const ACCENT_COLORS = {
  light: { from: "#ec4899", to: "#f97316" },
  dark: { from: "#f472b6", to: "#fb923c" },
} as const;

/** Resolves the accent gradient colors for a given resolved theme, defaulting to dark. */
export function resolveAccentColors(resolvedTheme: string | undefined): {
  from: string;
  to: string;
} {
  return resolvedTheme === "light" ? ACCENT_COLORS.light : ACCENT_COLORS.dark;
}

/** Wireframe placeholder shown while the lit scene (materials/HDRI) is still loading. */
function LoadingPlaceholder() {
  const { resolvedTheme } = useTheme();
  const { to } = resolveAccentColors(resolvedTheme);

  return (
    <mesh rotation={[0.4, 0.6, 0]}>
      <icosahedronGeometry args={[1.4, 1]} />
      <meshBasicMaterial color={to} wireframe />
    </mesh>
  );
}

function Jellyfish({
  scrollYProgress,
  pointer,
}: {
  scrollYProgress: import("framer-motion").MotionValue<number>;
  pointer: RefObject<{ x: number; y: number }>;
}) {
  const { resolvedTheme } = useTheme();
  const { from, to } = resolveAccentColors(resolvedTheme);
  const groupRef = useRef<Group>(null);
  const tentacleRefs = useRef<(Mesh | null)[]>([]);
  const rotation = useTransform(scrollYProgress, [0, 1], [0, scrollProgressToRotation(1)]);
  const burstScale = useTransform(scrollYProgress, (v) => scrollProgressToBurstScale(v));
  const recedeScale = useTransform(scrollYProgress, (v) => scrollProgressToRecedeScale(v));

  useFrame((state, delta) => {
    if (!groupRef.current) return;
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

    tentacleRefs.current.forEach((tentacle, i) => {
      if (!tentacle) return;
      tentacle.rotation.x = Math.sin(t * 1.6 + i) * 0.18;
      tentacle.rotation.z = Math.cos(t * 1.3 + i * 0.7) * 0.12;
    });
  });

  const tentacleAngles = Array.from({ length: TENTACLE_COUNT }, (_, i) => (i / TENTACLE_COUNT) * Math.PI * 2);

  return (
    <group ref={groupRef}>
      {/* Float adds a gentle independent bob/rotate on top of the scroll-driven
          transform above, so the jellyfish never sits perfectly still. */}
      <Float speed={1.2} rotationIntensity={0.15} floatIntensity={0.6}>
        {/* Bell: a squashed dome rendered as premium translucent gel/glass */}
        <Sphere args={[1.4, 64, 64]} scale={[1, 0.62, 1]} position={[0, 0.3, 0]}>
          <MeshTransmissionMaterial
            transmission={1}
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
            emissiveIntensity={0.2}
          />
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
// How quickly the flatten/tilt rotation eases toward its target each frame
// (MathUtils.damp's exponential-decay rate) -- higher settles faster, lower
// is smoother/laggier. Framerate-independent, unlike a fixed per-frame step.
const TILT_DAMP_LAMBDA = 8;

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
 *
 * Orbit architecture: a pivot group is rotated on the Y axis each frame
 * instead of recomputing the card's X/Z position from sin/cos every tick --
 * offloading the orbit motion to Three's own transform update rather than
 * fighting it with manual per-frame position writes. A single Y-rotation
 * only ever traces a circle, so the elliptical shape (ORBIT_RADIUS_X !=
 * ORBIT_RADIUS_Z) comes from a static, non-rotating scale on the OUTER
 * wrapper (applied after the pivot's rotation in the transform hierarchy,
 * so it stretches the already-rotated circle into an ellipse). That same
 * outer scale would squash the card's own shape if left uncorrected, so
 * cardRef carries the exact inverse scale to cancel it back out -- only
 * the ellipse math is shared with the position, not the card's geometry.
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
  const pivotRef = useRef<Group>(null);
  const cardRef = useRef<Group>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const localT = useTransform(scrollYProgress, [windowStart, windowStart + windowSize], [0, 1], {
    clamp: true,
  });

  useFrame((_state, delta) => {
    if (!pivotRef.current || !cardRef.current) return;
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
    // angle - PI/2 is the exact rotation that, once the outer ellipse-scale
    // is applied, reproduces the original sin(angle)*RADIUS_X /
    // cos(angle)*RADIUS_Z position -- derived from the Y-axis rotation
    // matrix, not approximated.
    pivotRef.current.rotation.y = angle - Math.PI / 2;

    // Tilt the card as it swings past the sides (bounded well short of a full
    // 90-degree edge-on turn, which would make it disappear to a sliver from
    // the camera's view), then blend that tilt back to fully flat (0) as it
    // nears the front of the orbit for maximum readability.
    const frontCloseness = Math.max(0, Math.cos(angle));
    const targetTilt = Math.sin(angle) * MAX_TILT_RADIANS * (1 - frontCloseness);
    // Damped rather than snapped to the target every frame: a framerate-
    // independent exponential ease, so the flatten/tilt transition stays
    // smooth even under uneven frame timing instead of jumping frame to frame.
    cardRef.current.rotation.y = MathUtils.damp(cardRef.current.rotation.y, targetTilt, TILT_DAMP_LAMBDA, delta);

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
    <group position={[0, -0.4, 0]} scale={[ORBIT_RADIUS_X, 1, ORBIT_RADIUS_Z]}>
      <group ref={pivotRef}>
        <group position={[1, 0, 0]}>
          <group ref={cardRef} scale={[1 / ORBIT_RADIUS_X, 1, 1 / ORBIT_RADIUS_Z]}>
            {/*
              occlude is intentionally omitted: "blending" reads the WebGL depth
              buffer to occlude the card behind the jellyfish, but that read was
              clipping a rectangular chunk out of the jellyfish mesh (a depth-sort
              bug), producing a black void. Without occlusion the card just renders
              in DOM order on top, which the pivot's own rotation/tilt already
              sells well enough.

              scale is 4x smaller than the card's actual CSS size (0.1 instead of
              0.4) while every CSS dimension below (width/padding/rounding/font
              sizes) is 4x larger than before -- the classic drei Html "scale-down"
              trick. Html renders the DOM at real CSS pixel density regardless of
              3D scale, so rendering 4x larger then shrinking via `scale` quadruples
              the effective pixel density of the text instead of stretching a
              small, blurry render.
            */}
            <Html transform scale={0.1} style={{ pointerEvents: "none" }}>
              <div
                ref={contentRef}
                className="relative w-320 overflow-hidden rounded-[3rem] border border-white/10 bg-black/80 p-28 text-left antialiased transform-gpu will-change-transform shadow-[inset_0_1px_1px_rgba(255,255,255,0.2),0_20px_40px_rgba(0,0,0,0.35)]"
              >
                <h2 className="text-7xl font-semibold text-foreground">{feature.title}</h2>
                <p className="mt-8 text-[56px] text-muted-foreground">{feature.body}</p>
                <BorderBeam />
              </div>
            </Html>
          </group>
        </group>
      </group>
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
  const DURATION_MS = 4800;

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

export function ScrollHeroScene() {
  const { scrollYProgress } = useScroll();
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
  // from scrolling alone to pause for. The real equivalent here is pausing
  // all rendering when the browser tab itself isn't visible: frameloop
  // "never" stops useFrame from firing entirely (not just capping
  // resolution) until the tab is focused again.
  const [isTabVisible, setIsTabVisible] = useState(true);

  useEffect(() => {
    function handleVisibilityChange() {
      setIsTabVisible(!document.hidden);
    }
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => document.removeEventListener("visibilitychange", handleVisibilityChange);
  }, []);

  if (prefersReducedMotion) {
    return <ReducedMotionFallback />;
  }

  return (
    <div
      aria-hidden="true"
      className="fixed inset-0 -z-10"
      onPointerMove={(e) => {
        pointer.current.x = (e.clientX / window.innerWidth) * 2 - 1;
        pointer.current.y = (e.clientY / window.innerHeight) * 2 - 1;
      }}
    >
      {/* dpr capped at 1.5 (not the OS-reported device pixel ratio, which is
          3 on many Retina/high-DPI screens) -- rendering at full native
          resolution on those screens is the single biggest cost driving the
          reported scroll lag, since every pixel is a WebGL fragment-shader
          cost that has nothing to do with visual fidelity beyond ~1.5x. */}
      <Canvas camera={{ position: [0, 8, 11] }} dpr={[1, 1.5]} frameloop={isTabVisible ? "always" : "never"}>
        <IntroCameraDescent />
        {/* Kept dim on purpose: the jellyfish swarm below should mostly read
            as dark silhouettes, lighting up only near the cursor's point
            light (see JellyfishSwarm). The main jellyfish stays visible via
            its own MeshTransmissionMaterial emissive glow. */}
        <ambientLight intensity={0.15} />
        <pointLight position={[5, 5, 5]} intensity={0.35} color={to} />
        <pointLight position={[-5, -3, 2]} intensity={0.25} color={from} />
        <Suspense fallback={<LoadingPlaceholder />}>
          <Jellyfish scrollYProgress={scrollYProgress} pointer={pointer} />
          <JellyfishSwarm accentFrom={from} accentTo={to} />
          <FeatureOrbitCards scrollYProgress={scrollYProgress} />
          <Environment preset="city" />
        </Suspense>
        {/* Soft bioluminescent glow: only bright emissive/highlight areas
            (the jellyfish's emissive bell/tentacles) bloom, giving a
            deep-sea aesthetic without washing out the feature cards. */}
        <EffectComposer>
          <Bloom intensity={0.6} luminanceThreshold={0.25} luminanceSmoothing={0.3} mipmapBlur />
        </EffectComposer>
      </Canvas>
    </div>
  );
}
