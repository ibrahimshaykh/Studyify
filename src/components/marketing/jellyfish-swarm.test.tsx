import { describe, expect, it } from "vitest";
import { clusterParameter, computeDrift, computeRepulsion, waveHomePosition } from "./jellyfish-swarm";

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
