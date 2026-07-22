"use client";

import { useFrame } from "@react-three/fiber";
import { Trail } from "@react-three/drei";
import { useMemo, useRef, useState } from "react";
import { Color, DoubleSide, type Group } from "three";

// "Shooting jellyfish": the sea's answer to a shooting star. Every so often
// one streaks across the field on a fast arc, trailing a glowing ribbon, then
// wraps and waits before its next run. A handful run on staggered timers so
// the sky always has one or two darting somewhere without ever feeling busy.
const SHOOTER_COUNT = 3;
// Each shooter's full cycle: it's only visibly gliding for STREAK_FRACTION
// of this, dark and waiting the rest -- so at any moment ~1 of the 3 is lit.
// A long cycle with a large streak fraction makes each crossing slow and
// graceful -- a jellyfish gliding across, not a comet whipping past.
const CYCLE_SECONDS_MIN = 14;
const CYCLE_SECONDS_MAX = 22;
const STREAK_FRACTION = 0.55;

type Shooter = {
  // Endpoints of the arc, well off either edge so it enters and exits unseen.
  from: [number, number, number];
  to: [number, number, number];
  // Mid-arc lift, so the path bows like a real trajectory instead of a
  // straight line.
  arcLift: number;
  cycle: number;
  phase: number;
  scale: number;
  colorMix: number;
};

function makeShooter(): Shooter {
  // Enter from a random point along the top/side margins, exit roughly
  // opposite, so runs cross the whole field at varied angles.
  const side = Math.random();
  const fromX = -14 + Math.random() * 6;
  const toX = 8 + Math.random() * 6;
  const fromY = 3 + Math.random() * 5;
  const toY = -6 + Math.random() * 6;
  const z = -6 + Math.random() * 5;
  return {
    from: side < 0.5 ? [fromX, fromY, z] : [toX, fromY, z],
    to: side < 0.5 ? [toX, toY, z] : [fromX, toY, z],
    arcLift: 1.5 + Math.random() * 2.5,
    cycle: CYCLE_SECONDS_MIN + Math.random() * (CYCLE_SECONDS_MAX - CYCLE_SECONDS_MIN),
    phase: Math.random(),
    scale: 0.16 + Math.random() * 0.14,
    colorMix: Math.random(),
  };
}

function OneShooter({ shooter, colors }: { shooter: Shooter; colors: Color[] }) {
  const groupRef = useRef<Group>(null);
  const bellRef = useRef<Group>(null);
  // Remounting the Trail each pass clears its position history, so it never
  // draws a hard line across the screen when the shooter teleports back to
  // its start for the next run.
  const [pass, setPass] = useState(0);
  const color = useMemo(
    () => colors[Math.floor(shooter.colorMix * colors.length) % colors.length],
    [colors, shooter.colorMix],
  );

  useFrame((state) => {
    const g = groupRef.current;
    if (!g) return;
    const t = state.clock.elapsedTime;
    const raw = t / shooter.cycle + shooter.phase;
    const currentPass = Math.floor(raw);
    if (currentPass !== pass) setPass(currentPass);
    // Local 0..1 progress within this shooter's own cycle.
    const local = (((raw % 1) + 1) % 1) / STREAK_FRACTION;
    if (local > 1) {
      // Between runs: parked far off-screen and invisible so the Trail has
      // nothing to draw.
      g.visible = false;
      return;
    }
    g.visible = true;
    const p = local;
    // Ease-in-out so it accelerates in and decelerates out rather than
    // crossing at a constant, mechanical speed.
    const eased = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
    const [fx, fy, fz] = shooter.from;
    const [tx, ty, tz] = shooter.to;
    g.position.set(
      fx + (tx - fx) * eased,
      fy + (ty - fy) * eased + Math.sin(eased * Math.PI) * shooter.arcLift,
      fz + (tz - fz) * eased,
    );
    // Face the direction of travel so the bell leads and tentacles trail,
    // like a jellyfish swimming rather than a tumbling rock.
    g.rotation.z = Math.atan2(ty - fy, tx - fx) - Math.PI / 2;
    // Fade the bell in at the start and out at the end of the glide.
    const fade = Math.sin(p * Math.PI);
    g.scale.setScalar(shooter.scale * (0.5 + 0.5 * fade));
    // Bell contraction pulse -- the jellyfish's swimming stroke.
    if (bellRef.current) {
      const pulse = Math.sin(t * 3);
      bellRef.current.scale.set(1 + pulse * 0.12, 0.6 - pulse * 0.1, 1 + pulse * 0.12);
    }
  });

  return (
    // The trailing ribbon is the "fast light" that streaks ahead of the
    // gliding jellyfish. Keyed by `pass` so each run gets a fresh trail with
    // no history carried across the respawn teleport (which otherwise draws a
    // line clear across the screen).
    <Trail key={pass} width={1.6} length={4} color={color} attenuation={(x) => x * x} decay={1.6}>
      <group ref={groupRef} visible={false}>
        <group ref={bellRef} scale={[1, 0.6, 1]}>
          {/* Bright bell -- the head of the gliding jellyfish. DoubleSide so
              the open dome's inner surface is filled too, never showing a
              hollow black underside as it turns. */}
          <mesh>
            <sphereGeometry args={[1, 20, 14, 0, Math.PI * 2, 0, Math.PI / 2]} />
            <meshBasicMaterial color={color} toneMapped={false} transparent opacity={0.95} side={DoubleSide} />
          </mesh>
        </group>
        {/* Trailing tentacle wisps under the bell. */}
        {[0, 1, 2, 3].map((i) => (
          <mesh key={i} position={[(i - 1.5) * 0.32, -0.75, 0]} rotation={[0, 0, (i - 1.5) * 0.12]}>
            <cylinderGeometry args={[0.05, 0.008, 1.3, 6]} />
            <meshBasicMaterial color={color} toneMapped={false} transparent opacity={0.7} side={DoubleSide} />
          </mesh>
        ))}
      </group>
    </Trail>
  );
}

/**
 * A small squad of shooting jellyfish streaking across the galaxy field on
 * staggered timers, each dragging a glowing ribbon trail. Pure eye-candy
 * layered over JellyfishSwarm; all motion is a deterministic function of the
 * clock, so there's no per-frame allocation or state to accumulate.
 */
export function ShootingJellyfish({
  accentFrom,
  accentTo,
  palette,
}: {
  accentFrom: string;
  accentTo: string;
  palette?: readonly string[];
}) {
  const shooters = useMemo(() => Array.from({ length: SHOOTER_COUNT }, makeShooter), []);
  const colors = useMemo(() => {
    const hexes = palette && palette.length > 0 ? palette : [accentFrom, accentTo];
    return hexes.map((hex) => new Color(hex));
  }, [palette, accentFrom, accentTo]);
  return (
    <>
      {shooters.map((shooter, i) => (
        <OneShooter key={i} shooter={shooter} colors={colors} />
      ))}
    </>
  );
}
