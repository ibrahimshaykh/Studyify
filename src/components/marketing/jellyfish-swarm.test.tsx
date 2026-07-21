import { describe, expect, it } from "vitest";
import {
  burstState,
  clusterParameter,
  computeDrift,
  computeRayRepulsion,
  computeRepulsion,
  flowParameter,
  galaxyCoreBoost,
  galaxyHomePosition,
  introScale,
  spiralArmAngle,
  waveHomePosition,
} from "./jellyfish-swarm";

describe("introScale", () => {
  it("is 0 before this instance's staggered start", () => {
    expect(introScale(0.5, 1, 2)).toBe(0);
  });

  it("is 1 once the ramp completes", () => {
    expect(introScale(3.5, 1, 2)).toBe(1);
    expect(introScale(100, 1, 2)).toBe(1);
  });

  it("grows monotonically through the ramp", () => {
    const early = introScale(1.4, 1, 2);
    const late = introScale(2.6, 1, 2);
    expect(early).toBeGreaterThan(0);
    expect(late).toBeGreaterThan(early);
    expect(late).toBeLessThan(1);
  });
});

describe("flowParameter", () => {
  it("starts at the pod's initial offset at t=0", () => {
    expect(flowParameter(0, 0.3, 60)).toBeCloseTo(0.3);
  });

  it("advances proportionally to elapsed time over the duration", () => {
    expect(flowParameter(15, 0.3, 60)).toBeCloseTo(0.55);
  });

  it("wraps back below 1 after a full traversal", () => {
    const u = flowParameter(60, 0.3, 60);
    expect(u).toBeGreaterThanOrEqual(0);
    expect(u).toBeLessThan(1);
    expect(u).toBeCloseTo(0.3);
  });
});

describe("burstState", () => {
  const BURST_AT = 0.86;

  it("keeps the leader whole and shards hidden before the burst point", () => {
    expect(burstState(0, BURST_AT)).toEqual({ leaderScale: 1, childScale: 0, childTravel: 0 });
    expect(burstState(0.85, BURST_AT)).toEqual({ leaderScale: 1, childScale: 0, childTravel: 0 });
  });

  it("shrinks the leader and pops the shards once the burst starts", () => {
    const mid = burstState(0.9, BURST_AT);
    expect(mid.leaderScale).toBeLessThan(1);
    expect(mid.childScale).toBeGreaterThan(0);
    expect(mid.childTravel).toBeGreaterThan(0);
  });

  it("fully replaces the leader with shards deep into the burst window", () => {
    const deep = burstState(0.93, BURST_AT);
    expect(deep.leaderScale).toBeCloseTo(0);
    expect(deep.childScale).toBeCloseTo(1);
  });

  it("keeps shards separating for the whole window", () => {
    const earlier = burstState(0.9, BURST_AT);
    const later = burstState(0.96, BURST_AT);
    expect(later.childTravel).toBeGreaterThan(earlier.childTravel);
  });

  it("fades the shards back out before the pod wraps to the far origin", () => {
    const nearEnd = burstState(0.999, BURST_AT);
    expect(nearEnd.childScale).toBeLessThan(0.1);
  });
});

describe("computeRayRepulsion", () => {
  // A ray looking straight down -Z from z=5 (like the camera).
  const origin = { x: 0, y: 0, z: 5 };
  const direction = { x: 0, y: 0, z: -1 };

  it("returns zero for positions behind the ray origin", () => {
    expect(computeRayRepulsion({ x: 0.5, y: 0, z: 9 }, origin, direction, 1, 0.2, 3)).toEqual({
      x: 0,
      y: 0,
      z: 0,
    });
  });

  it("returns zero for a position exactly on the ray", () => {
    expect(computeRayRepulsion({ x: 0, y: 0, z: -3 }, origin, direction, 1, 0.2, 3)).toEqual({
      x: 0,
      y: 0,
      z: 0,
    });
  });

  it("pushes a nearby position perpendicular away from the ray", () => {
    // 5 units along the ray, offset 0.5 in +x; radius there = 1 + 5*0.2 = 2.
    const push = computeRayRepulsion({ x: 0.5, y: 0, z: 0 }, origin, direction, 1, 0.2, 3);
    expect(push.x).toBeGreaterThan(0);
    expect(push.y).toBeCloseTo(0);
    expect(push.z).toBeCloseTo(0);
  });

  it("returns zero outside the effective radius", () => {
    // Radius at 5 units along is 2; an offset of 3 is outside it.
    expect(computeRayRepulsion({ x: 3, y: 0, z: 0 }, origin, direction, 1, 0.2, 3)).toEqual({
      x: 0,
      y: 0,
      z: 0,
    });
  });

  it("grows the repulsion zone with depth so far instances still react", () => {
    // Offset 1.5: outside the radius near the origin (1 + 1*0.2 = 1.2)...
    const near = computeRayRepulsion({ x: 1.5, y: 0, z: 4 }, origin, direction, 1, 0.2, 3);
    expect(near).toEqual({ x: 0, y: 0, z: 0 });
    // ...but inside it far along the ray (1 + 15*0.2 = 4).
    const far = computeRayRepulsion({ x: 1.5, y: 0, z: -10 }, origin, direction, 1, 0.2, 3);
    expect(far.x).toBeGreaterThan(0);
  });
});

describe("clusterParameter", () => {
  it("maps the endpoints 0 and 1 to themselves", () => {
    expect(clusterParameter(0, 4, 0.85)).toBeCloseTo(0);
    expect(clusterParameter(1, 4, 0.85)).toBeCloseTo(1);
  });

  it("is monotonically increasing for strength < 1", () => {
    let previous = clusterParameter(0, 4, 0.85);
    for (let u = 0.01; u <= 1; u += 0.01) {
      const current = clusterParameter(u, 4, 0.85);
      expect(current).toBeGreaterThan(previous);
      previous = current;
    }
  });

  it("compresses samples near clump centers and stretches them between", () => {
    // u=0 is a clump center (cos term at its max): outputs bunch up tightly.
    const nearClump = clusterParameter(0.02, 4, 0.85) - clusterParameter(0, 4, 0.85);
    expect(nearClump).toBeLessThan(0.02 * 0.5);
    // Halfway between clumps (u=0.125 for 4 clumps): outputs spread apart.
    const betweenClumps = clusterParameter(0.135, 4, 0.85) - clusterParameter(0.115, 4, 0.85);
    expect(betweenClumps).toBeGreaterThan(0.02);
  });

  it("is the identity when strength is 0", () => {
    expect(clusterParameter(0.37, 4, 0)).toBeCloseTo(0.37);
  });
});

describe("waveHomePosition", () => {
  it("flows from far negative depth toward the camera as u goes 0 to 1", () => {
    expect(waveHomePosition(0, 0, 0).z).toBeLessThan(-10);
    expect(waveHomePosition(1, 0, 0).z).toBeGreaterThan(0);
  });

  it("increases in z monotonically along the band", () => {
    expect(waveHomePosition(0.25, 0, 0).z).toBeLessThan(waveHomePosition(0.75, 0, 0).z);
  });

  it("sweeps from screen-left to screen-right in x", () => {
    expect(waveHomePosition(0, 0, 0).x).toBeLessThan(waveHomePosition(1, 0, 0).x);
  });

  it("applies the lateral offset to x exactly", () => {
    const base = waveHomePosition(0.5, 0, 0);
    const shifted = waveHomePosition(0.5, 2, 0);
    expect(shifted.x - base.x).toBeCloseTo(2);
  });

  it("applies the vertical offset to y exactly", () => {
    const base = waveHomePosition(0.5, 0, 0);
    const shifted = waveHomePosition(0.5, 0, -1.5);
    expect(shifted.y - base.y).toBeCloseTo(-1.5);
  });

  it("meanders in y rather than following a straight line", () => {
    const start = waveHomePosition(0, 0, 0);
    const end = waveHomePosition(1, 0, 0);
    const linearMidY = (start.y + end.y) / 2;
    // For 2 meander twists the quarter point carries the full sine amplitude.
    const quarter = waveHomePosition(0.25, 0, 0);
    const linearQuarterY = start.y + (end.y - start.y) * 0.25;
    expect(Math.abs(quarter.y - linearQuarterY)).toBeGreaterThan(1);
    // ...while the midpoint (sin(PI)=0) sits back on the straight line.
    expect(waveHomePosition(0.5, 0, 0).y).toBeCloseTo(linearMidY);
  });
});

describe("computeDrift", () => {
  const home = { x: 2, y: -1, z: 0.5 };

  it("returns the home position unchanged when driftRadius is 0", () => {
    expect(computeDrift(home, 5, 1.2, 0.3, 0)).toEqual(home);
  });

  it("offsets away from home when driftRadius is nonzero", () => {
    const result = computeDrift(home, 5, 1.2, 0.3, 0.8);
    expect(result).not.toEqual(home);
  });

  it("keeps the x offset within driftRadius for any t", () => {
    const driftRadius = 0.8;
    for (let t = 0; t < 20; t += 0.37) {
      const result = computeDrift(home, t, 1.2, 0.3, driftRadius);
      expect(Math.abs(result.x - home.x)).toBeLessThanOrEqual(driftRadius + 1e-9);
    }
  });

  it("is periodic in t with period 2*PI/speed on the x axis", () => {
    const speed = 0.3;
    const period = (2 * Math.PI) / speed;
    const a = computeDrift(home, 4, 1.2, speed, 0.8);
    const b = computeDrift(home, 4 + period, 1.2, speed, 0.8);
    expect(b.x).toBeCloseTo(a.x, 5);
  });
});

describe("computeRepulsion", () => {
  it("returns zero displacement when the position is exactly at the radius boundary", () => {
    const position = { x: 2, y: 0, z: 0 };
    const cursor = { x: 0, y: 0, z: 0 };
    expect(computeRepulsion(position, cursor, 2, 3)).toEqual({ x: 0, y: 0, z: 0 });
  });

  it("returns zero displacement when the position is beyond the radius", () => {
    const position = { x: 5, y: 0, z: 0 };
    const cursor = { x: 0, y: 0, z: 0 };
    expect(computeRepulsion(position, cursor, 2, 3)).toEqual({ x: 0, y: 0, z: 0 });
  });

  it("returns zero displacement when the position exactly matches the cursor", () => {
    const point = { x: 1, y: 1, z: 1 };
    expect(computeRepulsion(point, point, 2, 3)).toEqual({ x: 0, y: 0, z: 0 });
  });

  it("pushes the position directly away from the cursor when within radius", () => {
    const position = { x: 1, y: 0, z: 0 };
    const cursor = { x: 0, y: 0, z: 0 };
    // distance = 1, radius = 2, strength = 3 -> falloff = 1 - 1/2 = 0.5 -> push = 1.5
    const result = computeRepulsion(position, cursor, 2, 3);
    expect(result.x).toBeCloseTo(1.5);
    expect(result.y).toBeCloseTo(0);
    expect(result.z).toBeCloseTo(0);
  });

  it("pushes harder the closer the position is to the cursor", () => {
    const cursor = { x: 0, y: 0, z: 0 };
    const near = computeRepulsion({ x: 0.5, y: 0, z: 0 }, cursor, 2, 3);
    const far = computeRepulsion({ x: 1.5, y: 0, z: 0 }, cursor, 2, 3);
    expect(near.x).toBeGreaterThan(far.x);
  });
});

describe("spiralArmAngle", () => {
  it("starts each arm evenly spaced at radiusFraction 0", () => {
    expect(spiralArmAngle(0, 0, 3, 2.4)).toBeCloseTo(0);
    expect(spiralArmAngle(0, 1, 3, 2.4)).toBeCloseTo((Math.PI * 2) / 3);
    expect(spiralArmAngle(0, 2, 3, 2.4)).toBeCloseTo((Math.PI * 4) / 3);
  });

  it("winds by the full twist amount from radiusFraction 0 to 1", () => {
    const start = spiralArmAngle(0, 0, 3, 2.4);
    const end = spiralArmAngle(1, 0, 3, 2.4);
    expect(end - start).toBeCloseTo(2.4);
  });
});

describe("galaxyHomePosition", () => {
  it("places a point at the given polar radius/angle in x/z", () => {
    const point = galaxyHomePosition(4, 0, 0, 1);
    expect(point.x).toBeCloseTo(4);
    expect(point.z).toBeCloseTo(0);
  });

  it("flattens z by the depthFlatten factor", () => {
    const point = galaxyHomePosition(4, Math.PI / 2, 0, 0.4);
    expect(point.x).toBeCloseTo(0);
    expect(point.z).toBeCloseTo(4 * 0.4);
  });

  it("applies the vertical offset to y exactly", () => {
    const point = galaxyHomePosition(4, 0, 1.5, 0.4);
    expect(point.y).toBeCloseTo(1.5);
  });
});

describe("galaxyCoreBoost", () => {
  it("returns 1 + the full boost right at the core", () => {
    expect(galaxyCoreBoost(0, 1.6)).toBeCloseTo(2.6);
  });

  it("returns 1 (no boost) at the outer edge", () => {
    expect(galaxyCoreBoost(1, 1.6)).toBeCloseTo(1);
  });

  it("decreases monotonically from core to edge", () => {
    const near = galaxyCoreBoost(0.2, 1.6);
    const far = galaxyCoreBoost(0.8, 1.6);
    expect(near).toBeGreaterThan(far);
  });
});
