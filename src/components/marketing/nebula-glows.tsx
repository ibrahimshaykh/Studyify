"use client";

import { useFrame } from "@react-three/fiber";
import { useMemo, useRef } from "react";
import {
  AdditiveBlending,
  CanvasTexture,
  Color,
  NormalBlending,
  type Sprite as ThreeSprite,
} from "three";

// Small, dim, far-off glows — like distant galaxies seen from deep space —
// scattered around the edges of the field, well away from the hero's main
// central glow. Deliberately tiny and faint; they read as depth cues in the
// far background, not foreground blobs. Cheap (camera-facing sprites sharing
// one radial-gradient texture).
type Glow = {
  position: [number, number, number];
  size: number;
  colorMix: number;
  baseOpacity: number;
  pulseSpeed: number;
  pulsePhase: number;
};

// Pushed out toward the corners/edges and deep in Z (far behind the swarm),
// none near the centre where the main glow lives. Small sizes throughout.
const GLOWS: { position: [number, number, number]; size: number }[] = [
  { position: [-8, 3.5, -12], size: 1.3 },
  { position: [8.5, 4, -13], size: 1.1 },
  { position: [-9, -3, -11], size: 1.5 },
  { position: [9, -3.5, -12], size: 1.2 },
  { position: [-5.5, 4.5, -14], size: 0.9 },
  { position: [6.5, -4.5, -13], size: 1.0 },
  { position: [-10, 0.5, -13], size: 1.1 },
  { position: [10, 1, -14], size: 0.85 },
];

function createGlowTexture(): CanvasTexture {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const gradient = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  gradient.addColorStop(0, "rgba(255,255,255,0.95)");
  gradient.addColorStop(0.35, "rgba(255,255,255,0.28)");
  gradient.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);
  return new CanvasTexture(canvas);
}

function OneGlow({
  glow,
  texture,
  color,
  isDark,
}: {
  glow: Glow;
  texture: CanvasTexture;
  color: Color;
  isDark: boolean;
}) {
  const ref = useRef<ThreeSprite>(null);
  useFrame((state) => {
    if (!ref.current) return;
    const pulse = 0.7 + 0.3 * Math.sin(state.clock.elapsedTime * glow.pulseSpeed + glow.pulsePhase);
    (ref.current.material as { opacity: number }).opacity = glow.baseOpacity * pulse;
  });
  return (
    <sprite ref={ref} position={glow.position} scale={[glow.size, glow.size, 1]}>
      {/* Additive reads as luminous over the dark hero, but adds nothing on a
          light page (light + light = light), so light mode uses normal
          blending -- the tinted cloud then shows as a soft colour over white. */}
      <spriteMaterial
        map={texture}
        color={color}
        transparent
        opacity={glow.baseOpacity}
        depthWrite={false}
        blending={isDark ? AdditiveBlending : NormalBlending}
      />
    </sprite>
  );
}

/**
 * A scattered field of small, faint far-off nebula glows around the edges of
 * the scene — distant-galaxy depth cues kept well clear of the hero's main
 * central glow, and theme-aware so they stay visible in light mode.
 */
export function NebulaGlows({ palette, isDark }: { palette: readonly string[]; isDark: boolean }) {
  const texture = useMemo(createGlowTexture, []);
  const glows = useMemo<Glow[]>(
    () =>
      GLOWS.map((g, i) => ({
        ...g,
        colorMix: i / GLOWS.length,
        baseOpacity: (isDark ? 0.11 : 0.16) + Math.random() * 0.05,
        pulseSpeed: 0.15 + Math.random() * 0.2,
        pulsePhase: Math.random() * Math.PI * 2,
      })),
    [isDark],
  );
  const colors = useMemo(() => {
    const hexes = palette.length > 0 ? palette : ["#f472b6"];
    return glows.map((g) => new Color(hexes[Math.floor(g.colorMix * hexes.length) % hexes.length]));
  }, [palette, glows]);

  return (
    <>
      {glows.map((glow, i) => (
        <OneGlow key={i} glow={glow} texture={texture} color={colors[i]} isDark={isDark} />
      ))}
    </>
  );
}
