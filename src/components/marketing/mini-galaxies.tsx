"use client";

import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import {
  AdditiveBlending,
  CanvasTexture,
  Color,
  DoubleSide,
  type Group,
  type InstancedMesh,
  Object3D,
  SphereGeometry,
} from "three";

// A few tiny "galaxies" made of jellyfish, far behind the main swarm: each is
// a small two-armed spiral of minuscule bells in one coherent colour, with a
// glowing core, slowly rotating -- so from a distance it reads as a whole
// other jellyfish galaxy turning in deep space. Cheap: one InstancedMesh +
// one glow sprite per cluster, positions fixed, only the parent group spins.
type Cluster = {
  position: [number, number, number];
  radius: number;
  spin: number;
  tilt: [number, number, number];
  count: number;
  // Which palette hue this whole galaxy is built from -- one colour family
  // each, so the three galaxies read as distinct.
  colorIndex: number;
};

// Strewn at irregular, deliberately un-mirrored spots and different depths --
// one anchored up in the top-left corner, the rest at odd positions around the
// field (never paired off symmetrically), all kept clear of the centre where
// the hero copy and main glow sit. Distinct colour each, so they read as
// separate galaxies.
const CLUSTERS: Cluster[] = [
  // Top-left corner.
  { position: [-15.5, 8.5, -21], radius: 2, spin: 0.09, tilt: [0.6, 0.2, 0.35], count: 64, colorIndex: 4 },
  // Off to the right, near the vertical middle but pushed deep.
  { position: [13.5, 1.5, -26], radius: 1.5, spin: -0.08, tilt: [-0.5, 0.35, -0.2], count: 48, colorIndex: 7 },
  // Low and right-of-centre, closer in.
  { position: [4.5, -8.5, -18], radius: 1.7, spin: 0.06, tilt: [0.35, -0.5, 0.15], count: 54, colorIndex: 2 },
  // Far upper-right, furthest away and smallest-feeling.
  { position: [16.5, 6.5, -29], radius: 2.3, spin: -0.05, tilt: [-0.35, -0.3, 0.25], count: 72, colorIndex: 5 },
  // Lower-left, well away from the top-left one.
  { position: [-11, -6, -24], radius: 1.4, spin: 0.07, tilt: [0.2, 0.45, -0.3], count: 44, colorIndex: 1 },
];

const LIGHT_BELL_SCALE = 1.6;

const ARMS = 2;
const ARM_TWIST = 3;

function makeBellGeometry(): SphereGeometry {
  return new SphereGeometry(1, 8, 6, 0, Math.PI * 2, 0, Math.PI / 2);
}

function makeGlowTexture(): CanvasTexture {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, "rgba(255,255,255,0.9)");
  g.addColorStop(0.4, "rgba(255,255,255,0.22)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  return new CanvasTexture(canvas);
}

/** Per-instance local positions along a small two-armed spiral. */
function spiralPositions(cluster: Cluster): { x: number; y: number; z: number; scale: number; shade: number }[] {
  return Array.from({ length: cluster.count }, (_, i) => {
    const rf = Math.sqrt((i + 1) / cluster.count);
    const arm = i % ARMS;
    const angle = (arm / ARMS) * Math.PI * 2 + rf * ARM_TWIST + (Math.random() - 0.5) * 0.4;
    const r = rf * cluster.radius;
    return {
      x: Math.cos(angle) * r + (Math.random() - 0.5) * 0.1,
      y: (Math.random() - 0.5) * 0.16 * cluster.radius,
      z: Math.sin(angle) * r + (Math.random() - 0.5) * 0.1,
      scale: (0.05 + (1 - rf) * 0.07) * cluster.radius,
      // Brighter toward the core, dimmer at the rim -> depth within the arm.
      shade: (1 - rf) * 0.28 - 0.08,
    };
  });
}

function OneMiniGalaxy({
  cluster,
  geometry,
  glowTexture,
  palette,
  isDark,
}: {
  cluster: Cluster;
  geometry: SphereGeometry;
  glowTexture: CanvasTexture;
  palette: readonly string[];
  isDark: boolean;
}) {
  const groupRef = useRef<Group>(null);
  const meshRef = useRef<InstancedMesh>(null);
  const dummy = useMemo(() => new Object3D(), []);
  const points = useMemo(() => spiralPositions(cluster), [cluster]);
  const baseColor = useMemo(() => {
    const hexes = palette.length > 0 ? palette : ["#f472b6"];
    return new Color(hexes[cluster.colorIndex % hexes.length]);
  }, [palette, cluster.colorIndex]);

  useEffect(() => {
    const mesh = meshRef.current;
    if (!mesh) return;
    const color = new Color();
    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      // Light mode leans on bigger, saturated bells (not the halo, which can
      // only read as a pale haze over white) to make each galaxy visible.
      const s = isDark ? p.scale : p.scale * LIGHT_BELL_SCALE;
      dummy.position.set(p.x, p.y, p.z);
      dummy.scale.set(s, s * 0.6, s);
      dummy.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, Math.random() * Math.PI);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      // Shades of the one galaxy colour + a touch of hue jitter, so it reads
      // as a coherent coloured galaxy rather than confetti. Light mode keeps a
      // gentler core lift so the bells stay saturated against the page.
      const shade = p.shade + (Math.random() - 0.5) * 0.08;
      color.copy(baseColor).offsetHSL((Math.random() - 0.5) * 0.04, 0, isDark ? shade : shade * 0.4);
      mesh.setColorAt(i, color);
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }, [points, baseColor, dummy, isDark]);

  useFrame((_state, delta) => {
    if (groupRef.current) groupRef.current.rotation.y += delta * cluster.spin;
  });

  return (
    <group position={cluster.position} rotation={cluster.tilt}>
      {/* Faint glowing core so the cluster reads as a luminous galaxy, kept
          dim so the main swarm stays the focus. */}
      {/* renderOrder -1 draws the halo before the bells, so in light mode
          (normal blending) it sits behind them as a coloured glow instead of
          veiling them in a pale film. */}
      <sprite
        scale={[cluster.radius * (isDark ? 2.2 : 2.8), cluster.radius * (isDark ? 2.2 : 2.8), 1]}
        renderOrder={-1}
      >
        {/* Light mode needs a much stronger halo than dark: without additive
            blending, the faint alpha that glows over black barely tints a
            light page. (Light mode renders without the EffectComposer, so this
            alpha composites as a true coloured glow, not a milky haze.) */}
        <spriteMaterial
          map={glowTexture}
          color={baseColor}
          transparent
          opacity={isDark ? 0.18 : 0.75}
          depthWrite={false}
          blending={isDark ? AdditiveBlending : undefined}
        />
      </sprite>
      <group ref={groupRef}>
        <instancedMesh ref={meshRef} args={[geometry, undefined, cluster.count]}>
          {/* Nearly opaque in light mode so the small coloured bells read on a
              light background (translucent ones washed out). */}
          <meshBasicMaterial
            transparent
            opacity={isDark ? 0.5 : 1}
            side={DoubleSide}
            toneMapped={false}
            depthWrite={false}
          />
        </instancedMesh>
      </group>
    </group>
  );
}

/**
 * Small, far-off spiral galaxies each built from tiny jellyfish in one
 * coherent colour with a glowing core, turning slowly in the deep background
 * behind the main swarm.
 */
export function MiniGalaxies({ palette, isDark }: { palette: readonly string[]; isDark: boolean }) {
  const geometry = useMemo(makeBellGeometry, []);
  const glowTexture = useMemo(makeGlowTexture, []);
  return (
    <>
      {CLUSTERS.map((cluster, i) => (
        <OneMiniGalaxy
          key={i}
          cluster={cluster}
          geometry={geometry}
          glowTexture={glowTexture}
          palette={palette}
          isDark={isDark}
        />
      ))}
    </>
  );
}
