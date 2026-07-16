"use client";

import { useFrame } from "@react-three/fiber";
import { useMemo, useRef } from "react";
import type { InstancedMesh, PointLight } from "three";
import { DoubleSide, Object3D, Plane, Raycaster, Vector3 } from "three";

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

/**
 * Redistributes a uniform sample u in [0,1] so instances pile up into dense
 * periodic clumps with sparse gaps between them, instead of spreading
 * evenly. Subtracting a scaled sine keeps the map monotonic and endpoint-
 * preserving for strength < 1, while its derivative (1 - strength*cos)
 * shrinks near the clump centers — and sample density is the inverse of
 * that derivative, so small derivative = tight cluster, large = empty gap.
 */
export function clusterParameter(u: number, clumps: number, strength: number): number {
  return u - (strength / (2 * Math.PI * clumps)) * Math.sin(2 * Math.PI * clumps * u);
}

// The swarm's "river": a sweeping band that flows from far away at the top
// left of the scene down past the camera at the bottom right, with a sine
// meander giving it an S-curve instead of a straight diagonal. The camera
// rests at z=5.5 (see IntroCameraDescent in scroll-hero-scene.tsx), so
// WAVE_END puts the nearest instances right in front of it while WAVE_START
// pushes the farthest into the dark, 19+ units deep.
const WAVE_START: Vector3Like = { x: -18, y: 4.5, z: -14 };
const WAVE_END: Vector3Like = { x: 2.5, y: -2.5, z: 3 };
const WAVE_MEANDER_AMPLITUDE = 1.8;
const WAVE_MEANDER_TWISTS = 2;

/**
 * A point on the flowing wave: u in [0,1] travels along the band from its
 * far origin (u=0) to its near end (u=1); lateral/vertical are the
 * instance's offset from the band's spine. Lateral bleeds slightly into Z
 * so the band has volume rather than being a flat ribbon.
 */
export function waveHomePosition(u: number, lateral: number, vertical: number): Vector3Like {
  return {
    x: WAVE_START.x + (WAVE_END.x - WAVE_START.x) * u + lateral,
    y:
      WAVE_START.y +
      (WAVE_END.y - WAVE_START.y) * u +
      Math.sin(u * Math.PI * WAVE_MEANDER_TWISTS) * WAVE_MEANDER_AMPLITUDE +
      vertical,
    z: WAVE_START.z + (WAVE_END.z - WAVE_START.z) * u + lateral * 0.15,
  };
}

const SWARM_COUNT = 280;
// How clumpy the wave is: 4 dense knots along the band, with strength 0.85
// leaving genuinely empty dark stretches between them (see clusterParameter).
const WAVE_CLUMPS = 4;
const WAVE_CLUMP_STRENGTH = 0.85;
// Offsets from the band's spine. Triangular-distributed (see
// triangularOffset), so the band has a dense core and sparse fringes.
const WAVE_LATERAL_SPREAD = 2.6;
const WAVE_VERTICAL_SPREAD = 1.7;
// Intrinsic scale multiplier at the near end of the wave (on top of natural
// perspective): near-camera instances read huge, far ones become specks.
const NEAR_SCALE_BOOST = 2.4;
// Max radians/second of slow per-axis tumble, so instances roll naturally
// in the water instead of all holding one fixed orientation.
const TUMBLE_SPEED_MAX = 0.35;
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
  rotation: Vector3Like;
  tumbleSpeed: Vector3Like;
};

function randomInRange(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

/**
 * Sum of two uniform randoms gives a triangular distribution peaked at 0:
 * most offsets hug the band's spine, a few stray to the fringes — a dense
 * core without any gaussian machinery.
 */
function triangularOffset(spread: number): number {
  return (Math.random() + Math.random() - 1) * spread;
}

function createSwarmInstances(): SwarmInstance[] {
  return Array.from({ length: SWARM_COUNT }, () => {
    const u = clusterParameter(Math.random(), WAVE_CLUMPS, WAVE_CLUMP_STRENGTH);
    return {
      home: waveHomePosition(
        u,
        triangularOffset(WAVE_LATERAL_SPREAD),
        triangularOffset(WAVE_VERTICAL_SPREAD),
      ),
      phase: randomInRange(0, Math.PI * 2),
      speed: randomInRange(DRIFT_SPEED_MIN, DRIFT_SPEED_MAX),
      driftRadius: randomInRange(DRIFT_RADIUS_MIN, DRIFT_RADIUS_MAX),
      // u doubles as "closeness to camera" along the wave, so intrinsic
      // scale grows toward the near end on top of perspective itself.
      scale: randomInRange(SWARM_SCALE_MIN, SWARM_SCALE_MAX) * (1 + u * NEAR_SCALE_BOOST),
      rotation: {
        x: randomInRange(0, Math.PI * 2),
        y: randomInRange(0, Math.PI * 2),
        z: randomInRange(0, Math.PI * 2),
      },
      tumbleSpeed: {
        x: randomInRange(-TUMBLE_SPEED_MAX, TUMBLE_SPEED_MAX),
        y: randomInRange(-TUMBLE_SPEED_MAX, TUMBLE_SPEED_MAX),
        z: randomInRange(-TUMBLE_SPEED_MAX, TUMBLE_SPEED_MAX),
      },
    };
  });
}

/**
 * A dense, flowing wave of tiny gel jellyfish sweeping diagonally through
 * the scene behind the hero — clustered into knots with dark gaps between
 * them, spanning extreme depth (huge near the camera, specks far away),
 * each one tumbling slowly. Every instance drifts continuously and is
 * pushed away from the cursor's projected position; a point light bound to
 * the same cursor position is the main thing that makes nearby instances
 * visible, since the surrounding scene lighting is intentionally very dim
 * (see ScrollHeroScene's ambientLight/pointLight intensities).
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
      // dummy is shared across all instances, so rotation must be written
      // every iteration (not just position/scale): random initial pose plus
      // a slow constant-rate tumble per axis.
      dummy.rotation.set(
        instance.rotation.x + t * instance.tumbleSpeed.x,
        instance.rotation.y + t * instance.tumbleSpeed.y,
        instance.rotation.z + t * instance.tumbleSpeed.z,
      );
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
        {/* Hemisphere (thetaLength PI/2): an open bell dome rather than a
            closed ball, so each instance reads as a tiny jellyfish. */}
        <sphereGeometry args={[1, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2]} />
        {/* Glossy translucent gel: clearcoat + low roughness make the bells
            catch the cursor's point light with wet highlights, DoubleSide
            renders the hollow inside of the dome while tumbling. Still no
            `transmission` on purpose: any transmission > 0 on a
            MeshPhysicalMaterial makes three.js render the ENTIRE scene an
            extra time per frame just to feed these instances -- a huge cost
            that's visually invisible at this size and dimness.
            transparent+opacity keeps the translucency single-pass. */}
        <meshPhysicalMaterial
          color={accentTo}
          roughness={0.15}
          clearcoat={1}
          clearcoatRoughness={0.2}
          transparent
          opacity={0.65}
          emissive={accentFrom}
          emissiveIntensity={0.25}
          side={DoubleSide}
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
