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
