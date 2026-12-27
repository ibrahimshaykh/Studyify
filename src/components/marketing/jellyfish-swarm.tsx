"use client";

import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import type {
  BufferGeometry,
  InstancedMesh,
  MeshPhysicalMaterial as MeshPhysicalMaterialType,
  PointLight,
  WebGLProgramParametersWithUniforms,
} from "three";
import {
  Color,
  CylinderGeometry,
  DoubleSide,
  Object3D,
  Plane,
  Raycaster,
  SphereGeometry,
  Vector3,
} from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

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
  out?: Vector3Like,
): Vector3Like {
  const angle = t * speed + phase;
  const result = out ?? { x: 0, y: 0, z: 0 };
  result.x = home.x + Math.sin(angle) * driftRadius;
  result.y = home.y + Math.cos(angle * 0.7) * driftRadius * 0.5;
  result.z = home.z + Math.sin(angle * 0.5) * driftRadius * 0.5;
  return result;
}

/**
 * Displacement to add to `position` so it's pushed directly away from a
 * point `cursor`, strongest at zero distance and fading linearly to zero at
 * `radius`. The component itself uses computeRayRepulsion below (hover
 * should work at every depth, and a single point only covers one depth
 * plane); this point-based variant is kept as the simpler primitive.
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
 * Displacement pushing `position` directly away from the cursor's RAY
 * (origin + unit direction), not from a single projected point — so
 * hovering "over" an instance on screen repels it no matter how near or far
 * it sits in Z. The effective radius grows with depth along the ray
 * (`baseRadius + along * radiusGrowthPerUnit`), which keeps the repulsion
 * zone roughly constant in *screen* size instead of shrinking to nothing
 * for faraway instances. Zero for positions behind the ray origin, exactly
 * on the ray (no defined push direction), or outside the radius.
 */
export function computeRayRepulsion(
  position: Vector3Like,
  rayOrigin: Vector3Like,
  rayDirection: Vector3Like,
  baseRadius: number,
  radiusGrowthPerUnit: number,
  strength: number,
  out?: Vector3Like,
): Vector3Like {
  const result = out ?? { x: 0, y: 0, z: 0 };
  const rx = position.x - rayOrigin.x;
  const ry = position.y - rayOrigin.y;
  const rz = position.z - rayOrigin.z;
  const along = rx * rayDirection.x + ry * rayDirection.y + rz * rayDirection.z;
  if (along <= 0) {
    result.x = 0;
    result.y = 0;
    result.z = 0;
    return result;
  }
  const ox = rx - rayDirection.x * along;
  const oy = ry - rayDirection.y * along;
  const oz = rz - rayDirection.z * along;
  const distance = Math.hypot(ox, oy, oz);
  const radius = baseRadius + along * radiusGrowthPerUnit;
  if (distance === 0 || distance >= radius) {
    result.x = 0;
    result.y = 0;
    result.z = 0;
    return result;
  }
  const push = (1 - distance / radius) * strength;
  result.x = (ox / distance) * push;
  result.y = (oy / distance) * push;
  result.z = (oz / distance) * push;
  return result;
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
export function waveHomePosition(u: number, lateral: number, vertical: number, out?: Vector3Like): Vector3Like {
  const result = out ?? { x: 0, y: 0, z: 0 };
  result.x = WAVE_START.x + (WAVE_END.x - WAVE_START.x) * u + lateral;
  result.y =
    WAVE_START.y +
    (WAVE_END.y - WAVE_START.y) * u +
    Math.sin(u * Math.PI * WAVE_MEANDER_TWISTS) * WAVE_MEANDER_AMPLITUDE +
    vertical;
  result.z = WAVE_START.z + (WAVE_END.z - WAVE_START.z) * u + lateral * 0.15;
  return result;
}

/**
 * Where along the river a pod is right now: its starting offset u0 advanced
 * by elapsed time, wrapping back to the far origin after each full
 * traversal. Pure so the whole flow is a deterministic function of the
 * clock — no per-frame position state to accumulate or drift.
 */
export function flowParameter(t: number, u0: number, duration: number): number {
  return (u0 + t / duration) % 1;
}

/**
 * Birth ramp for the scene's load-in: 0 before this instance's staggered
 * start, easing out to 1 over `duration` — so the swarm grows into
 * existence one wave of bells after another instead of popping in fully
 * formed the moment the canvas mounts.
 */
export function introScale(t: number, stagger: number, duration: number): number {
  const local = (t - stagger) / duration;
  if (local <= 0) return 0;
  if (local >= 1) return 1;
  return 1 - Math.pow(1 - local, 3);
}

// Galaxy layout: how many spiral arms, how tightly they wind (extra radians
// of angle per unit of radius fraction), and the radius/depth/height bounds
// the whole field spans. Kept shallow in Z (depthFlatten) so the far edge of
// the spiral never pushes so deep it's lost in the dark and the near edge
// never reaches close enough to clip the camera.
const GALAXY_ARM_COUNT = 4;
const GALAXY_ARM_TWIST = 3.2;
const GALAXY_RADIUS_MIN = 0.6;
// Wide enough that the outermost jellyfish spill past every edge of the
// viewport, so the field reads as scattered across the whole page rather
// than pooled in the centre.
const GALAXY_RADIUS_MAX = 12;
const GALAXY_DEPTH_FLATTEN = 0.5;
// A generous vertical spread (independent of radius) keeps jellyfish filling
// the top and bottom of the screen too, not just a thin central band.
const GALAXY_VERTICAL_SPREAD = 4.5;
// A gentle core boost: sizes already vary widely (GALAXY_SCALE_MIN..MAX), so
// the core needs only a modest extra nudge to read as denser+bigger without
// producing a few oversized bells that break the "small, filled" look.
const GALAXY_CORE_SCALE_BOOST = 0.45;
const GALAXY_CORE_LIGHTNESS_BOOST = 0.28;

/**
 * The angle (radians) of a point on one spiral arm at a given fraction of
 * the field's radius: arms start GALAXY_ARM_COUNT-evenly-spaced apart and
 * wind by `twist` extra radians as radiusFraction grows from 0 to 1, so the
 * field reads as a handful of curling arms rather than a uniform disc.
 */
export function spiralArmAngle(radiusFraction: number, armIndex: number, armCount: number, twist: number): number {
  return (armIndex / armCount) * Math.PI * 2 + radiusFraction * twist;
}

/**
 * A pod's fixed "home" position on the galaxy field: polar coordinates
 * (radius, angle) flattened in Z like the removed card orbit so depth stays
 * bounded, with a vertical offset giving the field a thin disc's worth of
 * thickness instead of a flat plane.
 */
export function galaxyHomePosition(
  radius: number,
  angle: number,
  verticalOffset: number,
  depthFlatten: number,
  out?: Vector3Like,
): Vector3Like {
  const result = out ?? { x: 0, y: 0, z: 0 };
  result.x = radius * Math.cos(angle);
  result.y = verticalOffset;
  result.z = radius * Math.sin(angle) * depthFlatten;
  return result;
}

/**
 * Multiplier applied to both scale and color lightness so pods near the
 * galaxy's core (distanceFromCore near 0) render bigger and brighter than
 * pods toward the outer edge (distanceFromCore near 1).
 */
export function galaxyCoreBoost(distanceFromCore: number, maxBoost: number): number {
  return 1 + (1 - distanceFromCore) * maxBoost;
}

// Fraction of the journey where the burst begins, how fast the shards pop
// (as a fraction of the burst window), and over what tail fraction they
// shrink away before the pod wraps back to the far origin — so nothing
// visibly teleports on respawn.
const BURST_START_U = 0.86;
const BURST_POP_PORTION = 0.22;
const BURST_END_FADE_PORTION = 0.18;

/**
 * The end-of-river burst, as a pure function of the pod's progress u:
 * before BURST_START_U the leader swims alone (children collapsed to zero
 * scale inside it). Entering the burst window, the leader rapidly shrinks
 * away while the smaller shards pop outward (eased), then keep separating
 * (childTravel keeps growing) and finally fade out via scale in the last
 * portion of the window — after which the pod wraps to u=0 and regroups.
 */
type BurstState = { leaderScale: number; childScale: number; childTravel: number };

export function burstState(u: number, burstStartU: number, out?: BurstState): BurstState {
  const result = out ?? { leaderScale: 1, childScale: 0, childTravel: 0 };
  if (u < burstStartU) {
    result.leaderScale = 1;
    result.childScale = 0;
    result.childTravel = 0;
    return result;
  }
  const w = (u - burstStartU) / (1 - burstStartU);
  const pop = Math.min(w / BURST_POP_PORTION, 1);
  const easedPop = 1 - Math.pow(1 - pop, 3);
  const endFade = w > 1 - BURST_END_FADE_PORTION ? (1 - w) / BURST_END_FADE_PORTION : 1;
  result.leaderScale = 1 - easedPop;
  result.childScale = easedPop * endFade;
  result.childTravel = easedPop + w;
  return result;
}

// Fixed instance budget: every pod is 1 leader + 3 burst shards, all living
// in the same InstancedMesh. Shards spend most of the journey at zero scale
// (invisible, free) and only exist visually during the burst window.
const POD_SIZE = 4;
// Was 70: 280 instances with a custom per-vertex shader, DoubleSide
// rendering, and clearcoat PBR, recomputed every frame, was a real
// contributor to reported scroll lag on top of the swarm's own math cost.
// 48 still reads as a dense, flowing river (see the clustering/burst
// behavior below) at a meaningfully lighter GPU/CPU cost.
// Layout-dependent pod count: the auth backdrop's river stays at its
// original 48 (its look must not change), while the marketing hero's galaxy
// packs many more, smaller jellyfish so the field reads as densely "filled"
// rather than scattered. Both still live in one InstancedMesh / one draw
// call, so the extra count is cheap.
const RIVER_POD_COUNT = 48;
const GALAXY_POD_COUNT = 175;
function podCountFor(layout: SwarmLayout): number {
  return layout === "galaxy" ? GALAXY_POD_COUNT : RIVER_POD_COUNT;
}
// Three shared traversal speeds ("lanes") instead of fully random ones:
// pods within a lane keep their relative spacing forever, so the dense
// knots created by clusterParameter stay coherent while flowing instead of
// smearing out over time.
const FLOW_LANES = [58, 74, 92];
// How clumpy the river is: 4 dense knots along the band, with strength 0.85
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
// Staggered load-in: each pod starts growing INTRO_STAGGER_S after the
// previous one and takes INTRO_DURATION_S to reach full size, echoing the
// main jellyfish's wireframe-to-lit entrance instead of popping in.
const INTRO_STAGGER_S = 0.025;
const INTRO_DURATION_S = 1.8;
// Max radians/second of slow per-axis tumble; shards get their own (faster)
// values so they spin more frantically after the burst.
const TUMBLE_SPEED_MAX = 0.35;
const SHARD_TUMBLE_SPEED_MAX = 1.1;
// How far shards fly apart, in world units, scaled by the pod's size.
const BURST_TRAVEL_RADIUS = 1.5;
const SHARD_SCALE_MIN = 0.35;
const SHARD_SCALE_MAX = 0.6;
const DRIFT_RADIUS_MIN = 0.3;
const DRIFT_RADIUS_MAX = 0.9;
const DRIFT_SPEED_MIN = 0.15;
const DRIFT_SPEED_MAX = 0.4;
const SWARM_SCALE_MIN = 0.07;
const SWARM_SCALE_MAX = 0.21;
// Galaxy jellyfish run smaller than the river's, with a wider min:max ratio
// so sizes vary noticeably across the field (tiny specks up to small bells),
// reading as depth in a packed galaxy rather than one uniform size.
const GALAXY_SCALE_MIN = 0.03;
const GALAXY_SCALE_MAX = 0.11;
// Galaxy bells glow harder than the river's dim silhouettes -- the hero
// field should read as vibrant, crisp bioluminescence, not murk. Applied
// only to the galaxy layout so the auth river stays exactly as it was.
const GALAXY_EMISSIVE_INTENSITY = 0.8;
const RIVER_EMISSIVE_INTENSITY = 0.25;
// Light-mode galaxy bells are self-lit in their own colour: the dim scene
// lighting that reads as rich jewel tones over black reads as grey/brown mud
// over white.
const GALAXY_LIGHT_EMISSIVE_INTENSITY = 0.7;
// A slow, per-jelly hue drift applied to a minority of galaxy pods so a few
// jellyfish visibly shift colour over time (radians of hue per second is
// small -> a full colour wheel takes ~40s). Zero for the rest, which keep
// their fixed palette colour.
const GALAXY_COLOR_SHIFT_FRACTION = 0.12;
const GALAXY_COLOR_SHIFT_SPEED_MIN = 0.1;
const GALAXY_COLOR_SHIFT_SPEED_MAX = 0.22;
// The tiny tentacles ("feet") merged into each bell: count, where they hang
// from the rim, and their proportions relative to the unit bell.
const SWARM_TENTACLE_COUNT = 5;
const SWARM_TENTACLE_RING_RADIUS = 0.55;
const SWARM_TENTACLE_LENGTH = 0.9;
// Hover repulsion, measured from the cursor's ray (see computeRayRepulsion):
// the base radius applies right at the camera and grows with depth so the
// repulsion zone stays roughly constant in screen size.
const RAY_REPULSION_BASE_RADIUS = 0.9;
const RAY_REPULSION_RADIUS_GROWTH = 0.16;
const RAY_REPULSION_STRENGTH = 2.4;
// The depth (world Z) the cursor is projected onto each frame — used only
// to position the cursor's point light; repulsion uses the full ray.
const CURSOR_PLANE_Z = 0.5;
const CURSOR_LIGHT_INTENSITY = 8;
const CURSOR_LIGHT_DISTANCE = 4;
const CURSOR_LIGHT_DECAY = 2;
// Matches the main jellyfish's bell squash ratio (see Jellyfish in
// scroll-hero-scene.tsx) so the tiny swarm reads as the same species.
const BELL_SQUASH_Y = 0.62;
// Below this final scale an instance is effectively invisible; skip its
// repulsion math and just park it collapsed.
const MIN_VISIBLE_SCALE = 0.001;

type SwarmShard = {
  direction: Vector3Like;
  scaleRatio: number;
  rotation: Vector3Like;
  tumbleSpeed: Vector3Like;
};

// Per-pod color identity: where this pod sits on the accentFrom->accentTo
// blend, plus small hue/lightness jitter. Stored as factors (not resolved
// colors) so each pod keeps the same personality when the theme flips and
// the actual colors are re-derived from the new accent pair.
type PodColorMix = {
  mix: number;
  hueJitter: number;
  lightnessJitter: number;
  // Radians of hue drift per second; 0 for the fixed-colour majority.
  shiftSpeed: number;
};

export type SwarmLayout = "river" | "galaxy";

type SwarmPod = {
  // River-layout fields (unused when layout === "galaxy"):
  lateral: number;
  vertical: number;
  // Galaxy-layout fields (unused when layout === "river"):
  home: Vector3Like;
  distanceFromCore: number;
  // Shared fields:
  u0: number;
  flowDuration: number;
  baseScale: number;
  phase: number;
  speed: number;
  driftRadius: number;
  rotation: Vector3Like;
  tumbleSpeed: Vector3Like;
  shards: SwarmShard[];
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

function randomAngles(): Vector3Like {
  return {
    x: randomInRange(0, Math.PI * 2),
    y: randomInRange(0, Math.PI * 2),
    z: randomInRange(0, Math.PI * 2),
  };
}

function randomTumble(max: number): Vector3Like {
  return {
    x: randomInRange(-max, max),
    y: randomInRange(-max, max),
    z: randomInRange(-max, max),
  };
}

function randomUnitDirection(): Vector3Like {
  let x = 0;
  let y = 0;
  let z = 0;
  let length = 0;
  do {
    x = Math.random() * 2 - 1;
    y = Math.random() * 2 - 1;
    z = Math.random() * 2 - 1;
    length = Math.hypot(x, y, z);
  } while (length < 0.1);
  return { x: x / length, y: y / length, z: z / length };
}

/**
 * One shared geometry for every instance: the open hemisphere bell plus a
 * ring of thin tapered tentacles hanging from its rim, merged into a single
 * BufferGeometry so the whole swarm stays one draw call. The per-instance Y
 * squash applied at matrix time shortens the tentacles proportionally,
 * which reads naturally at this size; individual tentacle sway isn't
 * feasible with instancing and isn't missed under the tumble + drift.
 */
function createSwarmJellyGeometry(): BufferGeometry {
  const parts: BufferGeometry[] = [new SphereGeometry(1, 24, 16, 0, Math.PI * 2, 0, Math.PI / 2)];
  for (let i = 0; i < SWARM_TENTACLE_COUNT; i++) {
    const angle = (i / SWARM_TENTACLE_COUNT) * Math.PI * 2;
    const tentacle = new CylinderGeometry(0.05, 0.02, SWARM_TENTACLE_LENGTH, 5);
    tentacle.translate(
      Math.cos(angle) * SWARM_TENTACLE_RING_RADIUS,
      -SWARM_TENTACLE_LENGTH / 2,
      Math.sin(angle) * SWARM_TENTACLE_RING_RADIUS,
    );
    parts.push(tentacle);
  }
  return mergeGeometries(parts);
}

function createSwarmPods(layout: SwarmLayout): SwarmPod[] {
  const isGalaxy = layout === "galaxy";
  return Array.from({ length: podCountFor(layout) }, (_, podIndex) => {
    const shared = {
      u0: clusterParameter(Math.random(), WAVE_CLUMPS, WAVE_CLUMP_STRENGTH),
      flowDuration: FLOW_LANES[podIndex % FLOW_LANES.length],
      baseScale: isGalaxy
        ? randomInRange(GALAXY_SCALE_MIN, GALAXY_SCALE_MAX)
        : randomInRange(SWARM_SCALE_MIN, SWARM_SCALE_MAX),
      phase: randomInRange(0, Math.PI * 2),
      speed: randomInRange(DRIFT_SPEED_MIN, DRIFT_SPEED_MAX),
      driftRadius: randomInRange(DRIFT_RADIUS_MIN, DRIFT_RADIUS_MAX),
      rotation: randomAngles(),
      tumbleSpeed: randomTumble(TUMBLE_SPEED_MAX),
      shards: Array.from({ length: POD_SIZE - 1 }, () => ({
        direction: randomUnitDirection(),
        scaleRatio: randomInRange(SHARD_SCALE_MIN, SHARD_SCALE_MAX),
        rotation: randomAngles(),
        tumbleSpeed: randomTumble(SHARD_TUMBLE_SPEED_MAX),
      })),
    };

    if (layout === "galaxy") {
      // sqrt(uniform) spreads pods with even AREAL density across the disc
      // (equal jellyfish-per-square-unit at every radius) instead of piling
      // them in the middle -- so the field scatters evenly across the whole
      // viewport rather than accumulating in one central clump. A wider
      // angular jitter loosens the spiral arms so they read as a scattered
      // swirl, not tight rigid lanes.
      const radiusFraction = Math.sqrt(Math.random());
      const radius = GALAXY_RADIUS_MIN + (GALAXY_RADIUS_MAX - GALAXY_RADIUS_MIN) * radiusFraction;
      const armIndex = podIndex % GALAXY_ARM_COUNT;
      const angle =
        spiralArmAngle(radiusFraction, armIndex, GALAXY_ARM_COUNT, GALAXY_ARM_TWIST) + randomInRange(-0.5, 0.5);
      const verticalOffset = triangularOffset(GALAXY_VERTICAL_SPREAD);
      return {
        ...shared,
        lateral: 0,
        vertical: 0,
        home: galaxyHomePosition(radius, angle, verticalOffset, GALAXY_DEPTH_FLATTEN),
        distanceFromCore: radiusFraction,
      };
    }

    return {
      ...shared,
      lateral: triangularOffset(WAVE_LATERAL_SPREAD),
      vertical: triangularOffset(WAVE_VERTICAL_SPREAD),
      home: { x: 0, y: 0, z: 0 },
      distanceFromCore: 0,
    };
  });
}

/**
 * A dense field of tiny gel jellyfish behind the hero, in one of two spatial
 * layouts (see `SwarmLayout`): `"river"` (default) sweeps diagonally through
 * the scene as a flowing band -- used by the auth screens' background and,
 * historically, the marketing hero. `"galaxy"` arranges pods along a
 * handful of spiral arms with a denser, brighter core and a sparser, dimmer
 * edge -- used by the marketing hero. Both layouts share the same
 * instancing engine, drift/tumble, burst-into-shards cycle, per-pod color
 * mixing, and cursor interaction: hovering anywhere over the swarm pushes
 * nearby instances away (measured against the cursor's ray, so it works at
 * every depth), and a point light rides the cursor so instances glint as it
 * passes -- the surrounding scene lighting is intentionally very dim (see
 * ScrollHeroScene's / AuthBackdrop's light intensities).
 */
export function JellyfishSwarm({
  accentFrom,
  accentTo,
  isLowPower,
  layout = "river",
  palette,
  isLight = false,
}: {
  accentFrom: string;
  accentTo: string;
  isLowPower: boolean;
  layout?: SwarmLayout;
  isLight?: boolean;
  // Optional multi-hue palette (galaxy hero passes the 4-colour jelly
  // palette); when given, galaxy pods draw their base colour from it instead
  // of lerping the accent pair, for a richer, on-brand colourful field. The
  // river ignores it, preserving the auth backdrop's look.
  palette?: readonly string[];
}) {
  const meshRef = useRef<InstancedMesh>(null);
  const materialRef = useRef<MeshPhysicalMaterialType>(null);
  const lightRef = useRef<PointLight>(null);
  const pods = useMemo(() => createSwarmPods(layout), [layout]);
  const swarmCount = POD_SIZE * podCountFor(layout);
  const jellyGeometry = useMemo(createSwarmJellyGeometry, []);
  const dummy = useMemo(() => new Object3D(), []);
  const raycaster = useMemo(() => new Raycaster(), []);
  const cursorPlane = useMemo(() => new Plane(new Vector3(0, 0, 1), -CURSOR_PLANE_Z), []);
  const cursorPoint = useMemo(() => new Vector3(0, 0, CURSOR_PLANE_Z), []);
  // The galaxy leans into a richer, more colorful spread than the river:
  // a wider hue jitter fans each pod further around the accent pair (still
  // anchored to the theme's from->to family, never off-brand), and a wider
  // lightness jitter gives brighter jewels amongst dimmer ones.
  const isGalaxy = layout === "galaxy";
  // Galaxy keeps only a whisper of hue jitter so each palette colour stays
  // true and distinct (a pink stays pink, an orange stays orange) instead of
  // all four smearing toward the same muddy magenta; a modest lightness
  // jitter still gives brighter and dimmer jewels.
  const hueJitterRange = isGalaxy ? 0.02 : 0.035;
  const lightnessJitterRange = isGalaxy ? 0.1 : 0.1;
  const podColorMixes = useMemo<PodColorMix[]>(
    () =>
      pods.map(() => ({
        mix: Math.random(),
        hueJitter: (Math.random() * 2 - 1) * hueJitterRange,
        lightnessJitter: (Math.random() * 2 - 1) * lightnessJitterRange,
        shiftSpeed:
          isGalaxy && Math.random() < GALAXY_COLOR_SHIFT_FRACTION
            ? randomInRange(GALAXY_COLOR_SHIFT_SPEED_MIN, GALAXY_COLOR_SHIFT_SPEED_MAX)
            : 0,
      })),
    [pods, hueJitterRange, lightnessJitterRange, isGalaxy],
  );
  // Each pod's resolved base colour, captured so the per-frame hue-shift can
  // drift the colour-cycling pods away from it without re-deriving the whole
  // palette every frame.
  const podBaseColors = useRef<Color[]>([]);
  const wiggleShaderRef = useRef<WebGLProgramParametersWithUniforms | null>(null);
  // Reused every frame instead of allocated fresh per pod/shard: at 70 pods x
  // ~4 instances, the previous allocating versions of waveHomePosition /
  // computeDrift / computeRayRepulsion / burstState created ~500 short-lived
  // objects every single frame (~30k/sec at 60fps), which is exactly the
  // kind of churn that trips minor GC pauses -- visible as the stutter
  // reported during scroll, when the revolving cards are also animating.
  const scratchCenter = useMemo<Vector3Like>(() => ({ x: 0, y: 0, z: 0 }), []);
  const scratchDrifted = useMemo<Vector3Like>(() => ({ x: 0, y: 0, z: 0 }), []);
  const scratchRepulsion = useMemo<Vector3Like>(() => ({ x: 0, y: 0, z: 0 }), []);
  const scratchShardPos = useMemo<Vector3Like>(() => ({ x: 0, y: 0, z: 0 }), []);
  const scratchBurst = useMemo(() => ({ leaderScale: 1, childScale: 0, childTravel: 0 }), []);
  const scratchShiftColor = useMemo(() => new Color(), []);
  // True once any pod has a non-zero shiftSpeed, so the per-frame colour
  // update (and its buffer re-upload) is skipped entirely when nothing cycles.
  const hasColorShifters = useMemo(() => podColorMixes.some((m) => m.shiftSpeed !== 0), [podColorMixes]);

  // Tentacle wiggle: a minimal vertex-stage injection into the stock
  // physical material (user-requested; supersedes the earlier "no custom
  // GLSL" plan constraint). Tentacle vertices are exactly the ones below
  // y=0 in object space (the bell dome sits at y >= 0), so they sway with
  // amplitude growing toward the tips, desynced per instance via
  // gl_InstanceID. Still one draw call, full PBR lighting kept.
  const handleBeforeCompile = useMemo(
    () => (shader: WebGLProgramParametersWithUniforms) => {
      shader.uniforms.uTime = { value: 0 };
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nuniform float uTime;")
        .replace(
          "#include <begin_vertex>",
          `#include <begin_vertex>
          if (transformed.y < 0.0) {
            float podPhase = float(gl_InstanceID) * 1.7;
            // Each tentacle hangs at its own angle around the bell's rim, so
            // that angle is a stable per-tentacle identity: feeding it into
            // the two axes with different multipliers gives every foot its
            // own rhythm and sway direction instead of all moving together.
            float tentaclePhase = atan(transformed.z, transformed.x);
            float amp = -transformed.y * 0.22;
            transformed.x += sin(uTime * 2.6 + transformed.y * 4.0 + podPhase + tentaclePhase * 2.3) * amp;
            transformed.z += cos(uTime * 2.1 + transformed.y * 3.0 + podPhase + tentaclePhase * 3.1) * amp * 0.7;
          }`,
        );
      if (isGalaxy) {
        // Tint the emissive term by each instance's colour. A no-op in dark
        // mode, where the galaxy's emissiveIntensity is 0.
        shader.fragmentShader = shader.fragmentShader.replace(
          "#include <emissivemap_fragment>",
          `#include <emissivemap_fragment>
          #ifdef USE_COLOR
            totalEmissiveRadiance *= vColor.rgb;
          #endif`,
        );
      }
      wiggleShaderRef.current = shader;
    },
    [isGalaxy],
  );

  // Per-instance colors: each pod picks its own spot on the accent blend
  // (with slight hue/lightness jitter), shards a touch lighter than their
  // leader. Re-runs only when the theme's accent pair changes, so every
  // color always stays inside the active theme's family.
  useEffect(() => {
    const mesh = meshRef.current;
    if (!mesh) return;
    const from = new Color(accentFrom);
    const to = new Color(accentTo);
    // Galaxy with a palette: each pod claims one of the palette's hues, so
    // the field mixes pink, orange, teal and indigo jellyfish rather than a
    // single gradient. River (and galaxy without a palette) keeps the
    // accent-pair lerp untouched.
    const paletteColors = isGalaxy && palette && palette.length > 0 ? palette.map((hex) => new Color(hex)) : null;
    const podColor = new Color();
    const shardColor = new Color();
    for (let p = 0; p < pods.length; p++) {
      const identity = podColorMixes[p];
      // On white, a lighter core reads as washed-out pastel, so light mode
      // keeps core pods at full saturation and only lets jitter darken.
      const coreLightness =
        isGalaxy && !isLight ? (1 - pods[p].distanceFromCore) * GALAXY_CORE_LIGHTNESS_BOOST : 0;
      const lightnessJitter = isLight ? -Math.abs(identity.lightnessJitter) * 0.6 : identity.lightnessJitter;
      if (paletteColors) {
        podColor.copy(paletteColors[Math.floor(identity.mix * paletteColors.length) % paletteColors.length]);
      } else if (isGalaxy) {
        podColor.copy(from).lerp(to, identity.mix);
      } else {
        // River: one uniform colour (accentFrom) for the whole swarm, not a
        // blend toward accentTo -- was mixing pink through orange per pod,
        // which read as inconsistent rather than "the same jellyfish, many
        // of them". Lightness still varies a touch below for subtle depth.
        podColor.copy(from);
      }
      podColor.offsetHSL(isGalaxy ? identity.hueJitter : 0, 0, lightnessJitter + coreLightness);
      podBaseColors.current[p] = podColor.clone();
      mesh.setColorAt(p * POD_SIZE, podColor);
      shardColor.copy(podColor).offsetHSL(0, 0, isLight ? 0 : 0.08);
      for (let s = 1; s < POD_SIZE; s++) {
        mesh.setColorAt(p * POD_SIZE + s, shardColor);
      }
    }
    if (mesh.instanceColor) {
      mesh.instanceColor.needsUpdate = true;
    }
    // The per-instance emissive tint (see handleBeforeCompile) only compiles
    // in when the shader sees USE_INSTANCING_COLOR -- which requires
    // instanceColor to already exist. On first mount the material compiles
    // before this effect sets any colour, so force one recompile now that
    // instanceColor is populated, otherwise every galaxy bell falls back to
    // the uniform accent glow (all pink).
    if (isGalaxy && materialRef.current) {
      materialRef.current.needsUpdate = true;
    }
  }, [accentFrom, accentTo, pods, podColorMixes, isGalaxy, palette, isLight]);

  useFrame((state) => {
    if (!meshRef.current) return;

    // One ray per frame, shared by every instance. The plane projection is
    // only for the light's 3D position; repulsion uses the ray itself so it
    // reaches instances at any depth. If the ray misses the plane,
    // intersectPlane leaves cursorPoint at its last valid position.
    raycaster.setFromCamera(state.pointer, state.camera);
    raycaster.ray.intersectPlane(cursorPlane, cursorPoint);
    const rayOrigin = raycaster.ray.origin;
    const rayDirection = raycaster.ray.direction;

    const t = state.clock.elapsedTime;
    for (let p = 0; p < pods.length; p++) {
      const pod = pods[p];
      const u = flowParameter(t, pod.u0, pod.flowDuration);
      let center: Vector3Like;
      let podScale: number;
      if (layout === "galaxy") {
        // Fixed spiral-arm home; core-vs-edge boost (not river-style
        // "closeness to camera") shapes the scale. No intro ramp here: the
        // hero should paint its full field instantly rather than growing in
        // over ~2s, so the page reads as fast-loading.
        center = pod.home;
        const boost = galaxyCoreBoost(pod.distanceFromCore, GALAXY_CORE_SCALE_BOOST);
        podScale = pod.baseScale * boost;
      } else {
        // u doubles as "closeness to camera" along the river, so intrinsic
        // scale grows toward the near end on top of perspective itself.
        center = waveHomePosition(u, pod.lateral, pod.vertical, scratchCenter);
        podScale =
          pod.baseScale * (1 + u * NEAR_SCALE_BOOST) * introScale(t, p * INTRO_STAGGER_S, INTRO_DURATION_S);
      }
      const drifted = computeDrift(center, t, pod.phase, pod.speed, pod.driftRadius, scratchDrifted);
      // The burst-into-shards cycle stays a pure function of each pod's own
      // elapsed-time progress (`u`) regardless of layout -- in river mode
      // that's "reaching the end of the river"; in galaxy mode it's simply
      // this pod's own periodic cycle, since there's no journey to finish.
      const { leaderScale, childScale, childTravel } = burstState(u, BURST_START_U, scratchBurst);
      const leaderIndex = p * POD_SIZE;

      const finalLeaderScale = podScale * leaderScale;
      if (finalLeaderScale > MIN_VISIBLE_SCALE) {
        const repulsion = computeRayRepulsion(
          drifted,
          rayOrigin,
          rayDirection,
          RAY_REPULSION_BASE_RADIUS,
          RAY_REPULSION_RADIUS_GROWTH,
          RAY_REPULSION_STRENGTH,
          scratchRepulsion,
        );
        dummy.position.set(drifted.x + repulsion.x, drifted.y + repulsion.y, drifted.z + repulsion.z);
      } else {
        dummy.position.set(drifted.x, drifted.y, drifted.z);
      }
      // dummy is shared across all instances, so rotation must be written
      // every iteration: random initial pose plus a slow constant-rate
      // tumble per axis.
      dummy.rotation.set(
        pod.rotation.x + t * pod.tumbleSpeed.x,
        pod.rotation.y + t * pod.tumbleSpeed.y,
        pod.rotation.z + t * pod.tumbleSpeed.z,
      );
      dummy.scale.set(finalLeaderScale, finalLeaderScale * BELL_SQUASH_Y, finalLeaderScale);
      dummy.updateMatrix();
      meshRef.current.setMatrixAt(leaderIndex, dummy.matrix);

      for (let s = 0; s < pod.shards.length; s++) {
        const shard = pod.shards[s];
        const shardIndex = leaderIndex + 1 + s;
        const finalShardScale = podScale * shard.scaleRatio * childScale;
        if (finalShardScale <= MIN_VISIBLE_SCALE) {
          dummy.position.set(drifted.x, drifted.y, drifted.z);
          dummy.scale.set(0, 0, 0);
          dummy.updateMatrix();
          meshRef.current.setMatrixAt(shardIndex, dummy.matrix);
          continue;
        }
        // Shards fly outward from where the leader burst, farther for
        // bigger pods, continuing to separate for the rest of the window.
        const travel = childTravel * BURST_TRAVEL_RADIUS * (0.6 + podScale);
        scratchShardPos.x = drifted.x + shard.direction.x * travel;
        scratchShardPos.y = drifted.y + shard.direction.y * travel;
        scratchShardPos.z = drifted.z + shard.direction.z * travel;
        const sx = scratchShardPos.x;
        const sy = scratchShardPos.y;
        const sz = scratchShardPos.z;
        const repulsion = computeRayRepulsion(
          scratchShardPos,
          rayOrigin,
          rayDirection,
          RAY_REPULSION_BASE_RADIUS,
          RAY_REPULSION_RADIUS_GROWTH,
          RAY_REPULSION_STRENGTH,
          scratchRepulsion,
        );
        dummy.position.set(sx + repulsion.x, sy + repulsion.y, sz + repulsion.z);
        dummy.rotation.set(
          shard.rotation.x + t * shard.tumbleSpeed.x,
          shard.rotation.y + t * shard.tumbleSpeed.y,
          shard.rotation.z + t * shard.tumbleSpeed.z,
        );
        dummy.scale.set(finalShardScale, finalShardScale * BELL_SQUASH_Y, finalShardScale);
        dummy.updateMatrix();
        meshRef.current.setMatrixAt(shardIndex, dummy.matrix);
      }
    }
    meshRef.current.instanceMatrix.needsUpdate = true;

    // Slowly drift the hue of the colour-cycling pods around the wheel. Only
    // their instances are rewritten; the buffer is re-uploaded once per frame
    // and skipped entirely when no pod cycles.
    if (hasColorShifters && meshRef.current.instanceColor) {
      for (let p = 0; p < pods.length; p++) {
        const speed = podColorMixes[p].shiftSpeed;
        if (speed === 0) continue;
        const base = podBaseColors.current[p];
        if (!base) continue;
        scratchShiftColor.copy(base).offsetHSL((t * speed) % 1, 0, 0);
        const leaderIndex = p * POD_SIZE;
        meshRef.current.setColorAt(leaderIndex, scratchShiftColor);
        for (let s = 1; s < POD_SIZE; s++) {
          meshRef.current.setColorAt(leaderIndex + s, scratchShiftColor);
        }
      }
      meshRef.current.instanceColor.needsUpdate = true;
    }

    if (wiggleShaderRef.current) {
      wiggleShaderRef.current.uniforms.uTime.value = t;
    }

    if (lightRef.current) {
      lightRef.current.position.copy(cursorPoint);
    }
  });

  return (
    <>
      <instancedMesh ref={meshRef} args={[undefined, undefined, swarmCount]}>
        {/* Open bell dome + merged tentacle ring (see
            createSwarmJellyGeometry), one geometry for the whole swarm. */}
        <primitive object={jellyGeometry} attach="geometry" />
        {/* Glossy translucent gel: clearcoat + low roughness make the bells
            catch the cursor's point light with wet highlights, DoubleSide
            renders the hollow inside of the dome while tumbling. Still no
            `transmission` on purpose: any transmission > 0 on a
            MeshPhysicalMaterial makes three.js render the ENTIRE scene an
            extra time per frame just to feed these instances -- a huge cost
            that's visually invisible at this size and dimness.
            transparent+opacity keeps the translucency single-pass.
            clearcoat and DoubleSide are each their own per-fragment cost
            across all 192 instances -- dropped on low-power devices
            (reported still janky on mobile even after the hero bell's own
            fix) since the extra clearcoat specular lobe and backface
            rendering are subtle at this size/dimness and not worth paying
            for on weaker GPUs. */}
        <meshPhysicalMaterial
          ref={materialRef}
          // White diffuse so the per-instance colour (setColorAt) shows as
          // each bell's actual surface colour under the scene's light -- the
          // same, reliable mechanism the river uses. Galaxy runs emissive-free
          // (its colour comes from the bright white fill light in the scene,
          // then blooms), so nothing tints every bell toward one accent hue.
          color="#ffffff"
          roughness={0.15}
          // Was clearcoat=1 / clearcoatRoughness=0.2 -- a strong, tightly
          // concentrated specular lobe that, wherever it caught a point
          // light, overpowered the per-instance tint and read as a solid
          // white patch rather than a subtle wet highlight (most visible on
          // the auth backdrop's river, the one river-mode consumer with
          // clearcoat actually enabled -- the hero galaxy always runs with
          // isLowPower=true so clearcoat is already off there). Softer and
          // dimmer here keeps the "wet gel" look without ever outshining
          // the bell's own colour.
          clearcoat={isLowPower ? 0 : 0.35}
          clearcoatRoughness={0.5}
          transparent
          opacity={isGalaxy ? (isLight ? 1 : 0.95) : 0.65}
          emissive={isGalaxy ? "#ffffff" : accentFrom}
          emissiveIntensity={isGalaxy ? (isLight ? GALAXY_LIGHT_EMISSIVE_INTENSITY : 0) : RIVER_EMISSIVE_INTENSITY}
          // Always render both faces: the geometry is an open dome, so
          // front-face-only rendering shows a hollow black interior
          // whenever a bell tumbles (or is simply viewed from below, as on
          // the auth backdrop) enough to expose its concave underside.
          // DoubleSide makes the inner surface glow its colour too, so every
          // jellyfish reads as one solid colour from any angle, on any
          // device -- was gated off on low-power devices for a small perf
          // saving, but that traded a highly visible black-hollow artefact
          // for it, which isn't a fair trade at this instance count.
          side={DoubleSide}
          onBeforeCompile={handleBeforeCompile}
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
