"use client";

import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Environment, MeshDistortMaterial, Sphere } from "@react-three/drei";
import { useReducedMotion, useScroll, useTransform } from "framer-motion";
import { useTheme } from "next-themes";
import { Suspense, useRef, useState } from "react";
import type { Mesh } from "three";

export function scrollProgressToRotation(progress: number): number {
  return progress * Math.PI * 2;
}

const BURST_POINTS = [0.33, 0.66];
const BURST_WIDTH = 0.06;
const BURST_PEAK = 1.35;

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

function RotatingBlob({
  scrollYProgress,
  pointer,
}: {
  scrollYProgress: import("framer-motion").MotionValue<number>;
  pointer: { x: number; y: number };
}) {
  const { resolvedTheme } = useTheme();
  const { from, to } = resolveAccentColors(resolvedTheme);
  const meshRef = useRef<Mesh>(null);
  const rotation = useTransform(scrollYProgress, [0, 1], [0, scrollProgressToRotation(1)]);
  const burstScale = useTransform(scrollYProgress, (v) => scrollProgressToBurstScale(v));

  useFrame((_, delta) => {
    if (!meshRef.current) return;
    meshRef.current.rotation.y = rotation.get();
    meshRef.current.rotation.x = rotation.get() * 0.3;
    // Cursor-reactive tilt: ease current tilt toward pointer position each frame.
    const targetTiltX = pointer.y * 0.4;
    const targetTiltZ = -pointer.x * 0.4;
    meshRef.current.rotation.x += (targetTiltX - meshRef.current.rotation.x) * Math.min(delta * 4, 1);
    meshRef.current.rotation.z += (targetTiltZ - meshRef.current.rotation.z) * Math.min(delta * 4, 1);
    const scale = burstScale.get();
    meshRef.current.scale.setScalar(scale);
  });

  return (
    <Sphere ref={meshRef} args={[1.4, 64, 64]}>
      <MeshDistortMaterial
        color={to}
        emissive={from}
        emissiveIntensity={0.4}
        distort={0.35}
        speed={1.5}
        roughness={0.15}
        metalness={0.6}
      />
    </Sphere>
  );
}

/** One-shot mount animation: camera eases down from an aerial view into its resting position. */
function IntroCameraDescent() {
  const { camera } = useThree();
  const startTime = useRef<number | null>(null);
  const START_POSITION: [number, number, number] = [0, 6, 9];
  const REST_POSITION: [number, number, number] = [0, 0, 4];
  const DURATION_MS = 1800;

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
      className="absolute inset-0 -z-10 h-full w-full object-cover opacity-60"
    >
      <source src="/hero-blob-fallback.mp4" type="video/mp4" />
    </video>
  );
}

export function ScrollHeroScene() {
  const { scrollYProgress } = useScroll();
  const [pointer, setPointer] = useState({ x: 0, y: 0 });
  const prefersReducedMotion = useReducedMotion();
  const { resolvedTheme } = useTheme();
  const { from, to } = resolveAccentColors(resolvedTheme);

  if (prefersReducedMotion) {
    return <ReducedMotionFallback />;
  }

  return (
    <div
      aria-hidden="true"
      className="absolute inset-0 -z-10"
      onPointerMove={(e) => {
        const x = (e.clientX / window.innerWidth) * 2 - 1;
        const y = (e.clientY / window.innerHeight) * 2 - 1;
        setPointer({ x, y });
      }}
    >
      <Canvas camera={{ position: [0, 6, 9] }}>
        <IntroCameraDescent />
        <ambientLight intensity={0.6} />
        <pointLight position={[5, 5, 5]} intensity={1.2} color={to} />
        <pointLight position={[-5, -3, 2]} intensity={0.8} color={from} />
        <Suspense fallback={<LoadingPlaceholder />}>
          <RotatingBlob scrollYProgress={scrollYProgress} pointer={pointer} />
          <Environment preset="city" />
        </Suspense>
      </Canvas>
    </div>
  );
}
