"use client";

import { Canvas } from "@react-three/fiber";
import { Environment, Lightformer, Preload } from "@react-three/drei";
import { Bloom, EffectComposer } from "@react-three/postprocessing";
import { motion, useReducedMotion, useScroll, useSpring, useTransform } from "framer-motion";
import { useTheme } from "next-themes";
import { Suspense } from "react";
import { JellyfishSwarm } from "@/components/marketing/jellyfish-swarm";
import { MiniGalaxies } from "@/components/marketing/mini-galaxies";
import { ShootingJellyfish } from "@/components/marketing/shooting-jellyfish";
import { useCanvasFrameloop } from "@/components/marketing/use-canvas-frameloop";

// Moved to its own module so non-hero consumers (auth backdrop) don't pull
// this file's heavy import graph; re-exported here so existing imports and
// tests keep working unchanged.
export { resolveAccentColors } from "@/components/marketing/accent-colors";
import { JELLY_PALETTE, resolveAccentColors, resolveJellyPalette } from "@/components/marketing/accent-colors";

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

// Across this stretch of scroll the whole galaxy fades out, so it's fully
// black by the time the closing CTA scrolls to centre -- the CTA lands alone
// on a clean stage.
const GALAXY_FADE_START = 0.72;
const GALAXY_FADE_END = 0.92;

export function scrollProgressToGalaxyOpacity(progress: number): number {
  if (progress <= GALAXY_FADE_START) return 1;
  const t = Math.min((progress - GALAXY_FADE_START) / (GALAXY_FADE_END - GALAXY_FADE_START), 1);
  return 1 - t;
}

export function ScrollHeroScene() {
  const { scrollYProgress } = useScroll();
  // Re-times discrete wheel/trackpad scroll jumps into a continuous curve so
  // the scroll-driven galaxy fade glides instead of stepping.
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
  const isLight = resolvedTheme === "light";
  const frameloop = useCanvasFrameloop();

  if (prefersReducedMotion) {
    return <ReducedMotionFallback />;
  }

  return (
    // Quick fade-in on mount so nothing pops; the inner div layers a
    // scroll-driven fade-OUT on top as the user nears the closing CTA.
    <motion.div
      aria-hidden="true"
      className="fixed inset-0 -z-10"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.5, ease: "easeOut" }}
    >
      <motion.div style={{ opacity: galaxyOpacity, height: "100%" }}>
        {/* dpr capped at 2 (perceptual ceiling; shader cost scales with dpr^2).
            The camera starts at its resting position -- no aerial descent --
            so the field is fully framed on the first frame and the page reads
            as fast-loading. antialias off because EffectComposer renders
            through its own offscreen buffers; high-performance requests the
            discrete GPU on dual-GPU laptops. */}
        {/* flat = no tone mapping, matching what EffectComposer forces in dark
            mode, so light mode (which renders without the composer) keeps the
            same untouched palette colours. */}
        <Canvas
          flat
          camera={{ position: [0, 0, 5.5] }}
          dpr={[1, 2]}
          frameloop={frameloop}
          gl={{ antialias: false, powerPreference: "high-performance" }}
        >
          {/* Bright white ambient so every galaxy bell shows its own true
              palette colour (bells are diffuse-coloured, not emissive); the
              accent point lights add warm/cool depth without tinting the base
              colours away. */}
          <ambientLight intensity={1.1} />
          <pointLight position={[5, 5, 5]} intensity={0.5} color={to} />
          <pointLight position={[-5, -3, 2]} intensity={0.4} color={from} />
          <Suspense fallback={null}>
            {/* The galaxies use the luminous neon palette in both themes, so
                they glow in light mode the way they do in dark. */}
            <MiniGalaxies palette={JELLY_PALETTE.dark} isDark={!isLight} />
            <JellyfishSwarm
              accentFrom={from}
              accentTo={to}
              isLowPower
              layout="galaxy"
              palette={jellyPalette}
              isLight={isLight}
            />
            <ShootingJellyfish accentFrom={from} accentTo={to} palette={jellyPalette} />
            {/* Environment generated LOCALLY from light panels (no CDN HDRI
                fetch that can stall the scene on a cold load). */}
            {/* Dim, symmetric, mostly-neutral panels: they light the bells for
                reflections without casting a big off-centre warm wash -- the
                centred CSS glow behind the hero copy is the one main glow now. */}
            <Environment resolution={256}>
              <Lightformer intensity={0.5} position={[5, 3, 4]} scale={[6, 4, 1]} color="#ffffff" />
              <Lightformer intensity={0.5} position={[-5, -3, 3]} scale={[5, 3, 1]} color="#ffffff" />
              <Lightformer intensity={0.4} position={[0, 0, -6]} scale={[8, 5, 1]} color="#ffffff" />
            </Environment>
            <Preload all />
          </Suspense>
          {/* Soft bioluminescent bloom on the brightest bells; multisampling=0
              disables the composer's default 8x MSAA (near-invisible here, not
              free). */}
          {/* Tight bloom: only the brightest bells get a soft halo, so the
              scene never builds a big off-centre warm wash that competes with
              the centred CSS main glow behind the hero copy. */}
          {/* Dark mode only. Bloom adds nothing visible over a light page, and
              the composer's linear-space output mis-composites soft
              semi-transparent glows on the transparent canvas, washing them
              out to white over a light background. */}
          {!isLight && (
            <EffectComposer multisampling={0}>
              <Bloom intensity={0.4} luminanceThreshold={0.65} luminanceSmoothing={0.3} mipmapBlur />
            </EffectComposer>
          )}
        </Canvas>
      </motion.div>
    </motion.div>
  );
}
