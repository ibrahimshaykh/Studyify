// src/components/marketing/low-power-hero-scene.tsx
"use client";

import { Canvas } from "@react-three/fiber";
import { Environment, Lightformer, Preload } from "@react-three/drei";
import { Bloom, EffectComposer } from "@react-three/postprocessing";
import { motion, useReducedMotion, useScroll, useSpring } from "framer-motion";
import { useTheme } from "next-themes";
import { Suspense, useEffect, useRef, useState } from "react";
import {
  IntroCameraDescent,
  Jellyfish,
  LoadingPlaceholder,
  ReducedMotionFallback,
} from "@/components/marketing/scroll-hero-scene";
import { JellyfishSwarm } from "@/components/marketing/jellyfish-swarm";
import { resolveAccentColors } from "@/components/marketing/accent-colors";
import { useCanvasFrameloop } from "@/components/marketing/use-canvas-frameloop";

// The main jellyfish is a touch large relative to a phone's narrower
// viewport -- reads as slightly overwhelming there even though it's the
// same model as the capable tier. Not tied to the isLowPower/tier decision
// itself (a wide-viewport laptop reaching this scene via the runtime perf
// fallback shouldn't get a smaller jellyfish for no visual reason), so this
// is its own narrow-viewport-only check.
const MOBILE_JELLYFISH_SCALE = 0.8;
const NARROW_VIEWPORT_QUERY = "(max-width: 767px)";

function useIsNarrowViewport(): boolean {
  const [isNarrow, setIsNarrow] = useState(false);
  useEffect(() => {
    const query = window.matchMedia(NARROW_VIEWPORT_QUERY);
    const update = () => setIsNarrow(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return isNarrow;
}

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
  const isNarrowViewport = useIsNarrowViewport();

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
          <group scale={isNarrowViewport ? MOBILE_JELLYFISH_SCALE : 1}>
            <Jellyfish scrollYProgress={smoothScrollProgress} pointer={pointer} />
          </group>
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
