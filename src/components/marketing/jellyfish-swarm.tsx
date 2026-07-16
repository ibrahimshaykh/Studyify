"use client";

import { useFrame } from "@react-three/fiber";
import { useMemo, useRef } from "react";
import type { InstancedMesh, PointLight } from "three";
import { Object3D, Plane, Raycaster, Vector3 } from "three";

export type Vector3Like = { x: number; y: number; z: number };

/**
 * A gentle, bounded, periodic wander around `home`, desynced across
 * instances via `phase`. Each axis uses a different frequency multiplier so
 * the path isn't a flat circle/line — it reads as an organic drift.
 */
export function computeDrift(
  home: Vector3Like,
  t: number,
  phase: number,
  speed: number,
  driftRadius: number,
): Vector3Like {
  const angle = t * speed + phase;
  return {
    x: home.x + Math.sin(angle) * driftRadius,
    y: home.y + Math.cos(angle * 0.7) * driftRadius * 0.5,
    z: home.z + Math.sin(angle * 0.5) * driftRadius * 0.5,
  };
}

/**
 * Displacement to add to `position` so it's pushed directly away from
 * `cursor`, strongest at zero distance and fading linearly to zero at
 * `radius`. Returns a zero vector outside the radius (or exactly at the
 * cursor, to avoid a divide-by-zero direction).
 */
export function computeRepulsion(
  position: Vector3Like,
  cursor: Vector3Like,
  radius: number,
  strength: number,
): Vector3Like {
  const dx = position.x - cursor.x;
  const dy = position.y - cursor.y;
  const dz = position.z - cursor.z;
  const distance = Math.hypot(dx, dy, dz);
  if (distance === 0 || distance >= radius) {
    return { x: 0, y: 0, z: 0 };
  }
  const falloff = 1 - distance / radius;
  const push = falloff * strength;
  return {
    x: (dx / distance) * push,
    y: (dy / distance) * push,
    z: (dz / distance) * push,
  };
}

const SWARM_COUNT = 150;
// Home positions are scattered across this box (world units), mostly behind
// and around the main jellyfish (which sits near the origin; the camera
// rests at roughly z=5.5 after IntroCameraDescent).
const SWARM_HOME_RANGE_X = 9;
const SWARM_HOME_RANGE_Y = 5;
const SWARM_HOME_Z_MIN = -6;
const SWARM_HOME_Z_MAX = 2;
const DRIFT_RADIUS_MIN = 0.3;
const DRIFT_RADIUS_MAX = 0.9;
const DRIFT_SPEED_MIN = 0.15;
const DRIFT_SPEED_MAX = 0.4;
const SWARM_SCALE_MIN = 0.05;
const SWARM_SCALE_MAX = 0.16;
// How far (world units) a cursor push reaches, and how strong it is at zero
// distance -- see computeRepulsion above.
const REPULSION_RADIUS = 2.2;
const REPULSION_STRENGTH = 2.5;
// The depth (world Z) the cursor is projected onto each frame.
const CURSOR_PLANE_Z = 0.5;
const CURSOR_LIGHT_INTENSITY = 8;
const CURSOR_LIGHT_DISTANCE = 4;
const CURSOR_LIGHT_DECAY = 2;
// Matches the main jellyfish's bell squash ratio (see Jellyfish in
// scroll-hero-scene.tsx) so the tiny swarm reads as the same species.
const BELL_SQUASH_Y = 0.62;

type SwarmInstance = {
  home: Vector3Like;
  phase: number;
  speed: number;
  driftRadius: number;
  scale: number;
};

function randomInRange(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

function createSwarmInstances(): SwarmInstance[] {
  return Array.from({ length: SWARM_COUNT }, () => ({
    home: {
      x: randomInRange(-SWARM_HOME_RANGE_X, SWARM_HOME_RANGE_X),
      y: randomInRange(-SWARM_HOME_RANGE_Y, SWARM_HOME_RANGE_Y),
      z: randomInRange(SWARM_HOME_Z_MIN, SWARM_HOME_Z_MAX),
    },
    phase: randomInRange(0, Math.PI * 2),
    speed: randomInRange(DRIFT_SPEED_MIN, DRIFT_SPEED_MAX),
    driftRadius: randomInRange(DRIFT_RADIUS_MIN, DRIFT_RADIUS_MAX),
    scale: randomInRange(SWARM_SCALE_MIN, SWARM_SCALE_MAX),
  }));
}

/**
 * A dark, ambient swarm of tiny glass jellyfish behind the hero's main
 * jellyfish. Each instance drifts continuously and is pushed away from the
 * cursor's projected position; a point light bound to the same cursor
 * position is the only thing that makes nearby instances visible, since the
 * surrounding scene lighting is intentionally very dim (see
 * ScrollHeroScene's ambientLight/pointLight intensities).
 */
export function JellyfishSwarm({ accentFrom, accentTo }: { accentFrom: string; accentTo: string }) {
  const meshRef = useRef<InstancedMesh>(null);
  const lightRef = useRef<PointLight>(null);
  const instances = useMemo(createSwarmInstances, []);
  const dummy = useMemo(() => new Object3D(), []);
  const raycaster = useMemo(() => new Raycaster(), []);
  const cursorPlane = useMemo(() => new Plane(new Vector3(0, 0, 1), -CURSOR_PLANE_Z), []);
  const cursorPoint = useMemo(() => new Vector3(0, 0, CURSOR_PLANE_Z), []);

  useFrame((state) => {
    if (!meshRef.current) return;

    // One projection per frame (not per-instance): if the ray is parallel to
    // the plane (no intersection), intersectPlane leaves cursorPoint
    // untouched, so it just holds its last valid position for that frame.
    raycaster.setFromCamera(state.pointer, state.camera);
    raycaster.ray.intersectPlane(cursorPlane, cursorPoint);

    const t = state.clock.elapsedTime;
    for (let i = 0; i < instances.length; i++) {
      const instance = instances[i];
      const drifted = computeDrift(instance.home, t, instance.phase, instance.speed, instance.driftRadius);
      const repulsion = computeRepulsion(drifted, cursorPoint, REPULSION_RADIUS, REPULSION_STRENGTH);
      dummy.position.set(drifted.x + repulsion.x, drifted.y + repulsion.y, drifted.z + repulsion.z);
      dummy.scale.set(instance.scale, instance.scale * BELL_SQUASH_Y, instance.scale);
      dummy.updateMatrix();
      meshRef.current.setMatrixAt(i, dummy.matrix);
    }
    meshRef.current.instanceMatrix.needsUpdate = true;

    if (lightRef.current) {
      lightRef.current.position.copy(cursorPoint);
    }
  });

  return (
    <>
      <instancedMesh ref={meshRef} args={[undefined, undefined, SWARM_COUNT]}>
        <sphereGeometry args={[1, 12, 12]} />
        {/* No `transmission` here on purpose: any transmission > 0 on a
            MeshPhysicalMaterial makes three.js render the ENTIRE scene an
            extra time per frame (the transmission pass) just to feed these
            instances -- a huge cost that's visually invisible on tiny, dim,
            0.05-0.16-scale silhouettes. transparent+opacity+emissive alone
            reads identically at this size and keeps the frame single-pass. */}
        <meshPhysicalMaterial
          color={accentTo}
          roughness={0.3}
          transparent
          opacity={0.5}
          emissive={accentFrom}
          emissiveIntensity={0.3}
        />
      </instancedMesh>
      <pointLight
        ref={lightRef}
        color={accentTo}
        intensity={CURSOR_LIGHT_INTENSITY}
        distance={CURSOR_LIGHT_DISTANCE}
        decay={CURSOR_LIGHT_DECAY}
      />
    </>
  );
}
