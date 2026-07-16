"use client";

import { Canvas, useFrame } from "@react-three/fiber";
import { Environment, MeshDistortMaterial, Sphere } from "@react-three/drei";
import { useReducedMotion, useScroll, useTransform } from "framer-motion";
import { useTheme } from "next-themes";
import { Suspense, useRef, useState } from "react";
import type { Mesh } from "three";

export function scrollProgressToRotation(progress: number): number {
  return progress * Math.PI * 2;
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

  useFrame((_, delta) => {
    if (!meshRef.current) return;
    meshRef.current.rotation.y = rotation.get();
    meshRef.current.rotation.x = rotation.get() * 0.3;
    // Cursor-reactive tilt: ease current tilt toward pointer position each frame.
    const targetTiltX = pointer.y * 0.4;
    const targetTiltZ = -pointer.x * 0.4;
    meshRef.current.rotation.x += (targetTiltX - meshRef.current.rotation.x) * Math.min(delta * 4, 1);
    meshRef.current.rotation.z += (targetTiltZ - meshRef.current.rotation.z) * Math.min(delta * 4, 1);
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
      <Canvas camera={{ position: [0, 0, 4] }}>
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
