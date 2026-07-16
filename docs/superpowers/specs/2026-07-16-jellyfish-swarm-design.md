# Cursor-reactive jellyfish swarm

## Goal

Replace the robot mascot with a dark, ambient background swarm of tiny glass
jellyfish behind the hero's main jellyfish. The swarm drifts continuously,
is repelled by the cursor, and only lights up (bioluminesces) when the
cursor is near — turning the cursor into a light source you can "paint"
the scene with.

## Scope

- Remove `RobotMascot`: delete `src/components/marketing/robot-mascot.tsx`,
  its test `robot-mascot.test.tsx`, and its mount in `marketing-page.tsx`.
- Add a new swarm to `ScrollHeroScene`'s existing `<Canvas>`, in a new file
  `src/components/marketing/jellyfish-swarm.tsx`.
- Dim the scene's ambient/point lights so the swarm mostly reads as dark
  silhouettes except near the cursor light.
- Keep the main jellyfish (`RotatingBlob`) and its existing pointer-tilt
  behavior unchanged; the swarm is additive.
- Out of scope: touch/mobile cursor equivalent (no touch-drag repulsion),
  custom GLSL shaders (see "Instancing approach" below), changing the
  main jellyfish's material/behavior.

## Architecture

### `jellyfish-swarm.tsx`

A single component, `JellyfishSwarm`, mounted inside `ScrollHeroScene`'s
`<Canvas>` alongside `RotatingBlob`. Props: `pointer: RefObject<{x:number,
y:number}>` (the same normalized -1..1 cursor ref `ScrollHeroScene` already
maintains).

**Instances**: `SWARM_COUNT = 150`. On mount (`useMemo`), generate an array
of `{ home: Vector3, phase: number, speed: number, scale: number }` for each
instance — random home position scattered across a wide X/Y range and a Z
range behind/around the main jellyfish, a random phase offset for drift
desync, a small per-instance speed variance, and a small random scale
variance (visual variety). This array is computed once, not per frame.

**Geometry/material**: one `InstancedMesh` with `SWARM_COUNT` count, using a
simplified squashed-sphere geometry (low-poly sphere, matching the main
jellyfish's silhouette) and a single shared `MeshPhysicalMaterial`
(`transmission`, `roughness`, `thickness`, low `opacity`, faint
`emissive`/`emissiveIntensity` so they can catch the cursor light) — not
`MeshTransmissionMaterial` (too expensive multiplied by 150 instances).

**Per-frame update (`useFrame`)**:
1. Project `pointer.current` (screen-space, -1..1) onto a fixed-depth plane
   in front of the swarm to get one `cursorPoint: Vector3` for this frame
   (one raycast/projection, not per-instance).
2. For each instance:
   - Compute a drift offset from `sin/cos(elapsedTime * instance.speed +
     instance.phase)` around `instance.home`.
   - Compute distance from `cursorPoint` to the drifted position.
   - If within `REPULSION_RADIUS`, push the instance away from
     `cursorPoint` with strength inversely proportional to distance
     (stronger when closer), added on top of the drift position.
   - Write the resulting position (and the instance's scale) into a single
     reusable `Object3D` (`dummy`), call `dummy.updateMatrix()`, then
     `mesh.setMatrixAt(i, dummy.matrix)`.
   - No React state or per-instance components are touched — this is a
     plain mutable loop over a plain array, direct ref/matrix mutation only.
3. After the loop, set `mesh.instanceMatrix.needsUpdate = true` once.
4. Set the cursor `PointLight`'s `position` directly (ref mutation, no
   state) to `cursorPoint`.

**Cursor light**: one `PointLight` inside `JellyfishSwarm`, high
`intensity`, tight `distance`/`decay` falloff so illumination only reaches
nearby swarm members, not the whole scene.

**Convergence back**: when the cursor moves away, instances aren't teleported
back — the repulsion contribution naturally shrinks to ~0 outside
`REPULSION_RADIUS`, so they resume their drift path smoothly (no separate
"return" state machine needed).

### Instancing approach

Explicitly: standard React Three Fiber pattern — one `InstancedMesh`, matrix
mutation via a shared dummy `Object3D` in `useFrame`, no custom vertex
shader / `ShaderMaterial`. This is the idiomatic, performant approach at
this instance count and keeps the code readable; a custom shader is not
in scope unless CPU-side profiling shows it's needed.

### Scene lighting changes (in `scroll-hero-scene.tsx`)

- Lower `ambientLight` intensity and the two existing colored `pointLight`
  intensities substantially, so the base scene reads as dark/dim.
- The main jellyfish stays visible via its own `MeshTransmissionMaterial`
  emissive glow (already in place) — it is not otherwise re-lit as part of
  this change.
- `JellyfishSwarm` is only mounted when `!prefersReducedMotion` (the
  existing `ReducedMotionFallback` branch already returns early, so this
  falls out naturally — no separate check needed inside the component).

## Data flow

```
ScrollHeroScene
  pointer (useRef, mutated by onPointerMove — already exists)
    -> RotatingBlob (existing pointer-tilt, unchanged)
    -> JellyfishSwarm (new)
         useFrame:
           pointer.current -> cursorPoint (projected once/frame)
           per instance: home + drift(t, phase) + repulsion(cursorPoint) -> dummy.matrix -> setMatrixAt
           cursorPoint -> pointLightRef.current.position
```

## Testing

Extract the pure per-instance math into standalone exported functions
(mirroring this file's existing pattern of exporting pure functions like
`scrollProgressToBurstScale` for Vitest coverage):

- `computeDrift(home: Vector3Like, t: number, phase: number, speed: number): Vector3Like`
- `computeRepulsion(position: Vector3Like, cursor: Vector3Like, radius: number): Vector3Like`
  (returns a displacement vector, zero outside `radius`)

Unit test both in `jellyfish-swarm.test.tsx`: drift is periodic/bounded,
repulsion is zero beyond the radius and points away from the cursor when
inside it. The `useFrame` loop itself and `InstancedMesh` wiring are not
unit-tested (consistent with how `RotatingBlob`'s `useFrame` isn't tested
directly today) — only the pure math it calls.

Also: a small test/assertion (or just manual removal + `grep` check) that
`RobotMascot` is no longer imported/rendered anywhere.

## Tunable constants (top of `jellyfish-swarm.tsx`)

`SWARM_COUNT`, `REPULSION_RADIUS`, repulsion strength, drift speed range,
drift radius range, cursor-plane depth, point light `intensity`/`distance`/
`decay` — grouped at the top of the file so they can be adjusted after
seeing the effect live, per the project's existing convention of naming
tunable constants near the top of `scroll-hero-scene.tsx`.
