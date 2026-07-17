import { describe, expect, it } from "vitest";
import {
  pointerPush2D,
  relaxToward,
  riseWrap,
  wobbleOffset,
} from "./abyss-backdrop";

describe("riseWrap", () => {
  it("moves the particle upward (y decreases) over time", () => {
    expect(riseWrap(0.5, 0.1, 1)).toBeCloseTo(0.4);
  });

  it("wraps back to the bottom when the particle rises past the top", () => {
    const y = riseWrap(0.05, 0.1, 1);
    expect(y).toBeGreaterThanOrEqual(0);
    expect(y).toBeLessThan(1);
    expect(y).toBeCloseTo(0.95);
  });

  it("stays within [0, 1) for any elapsed time", () => {
    for (let dt = 0; dt < 30; dt += 0.7) {
      const y = riseWrap(0.3, 0.25, dt);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThan(1);
    }
  });
});

describe("wobbleOffset", () => {
  it("is zero when amplitude is zero", () => {
    expect(wobbleOffset(5, 0, 1.3, 0.4)).toBe(0);
  });

  it("stays within the amplitude for any t", () => {
    const amp = 0.02;
    for (let t = 0; t < 20; t += 0.31) {
      expect(Math.abs(wobbleOffset(t, amp, 1.3, 0.4))).toBeLessThanOrEqual(amp + 1e-9);
    }
  });

  it("is periodic in t with period 2*PI/frequency", () => {
    const freq = 1.3;
    const period = (2 * Math.PI) / freq;
    expect(wobbleOffset(2 + period, 0.02, freq, 0.4)).toBeCloseTo(
      wobbleOffset(2, 0.02, freq, 0.4),
      5,
    );
  });
});

describe("pointerPush2D", () => {
  it("returns zero displacement at or beyond the radius", () => {
    expect(pointerPush2D(100, 0, 0, 0, 100, 30)).toEqual({ x: 0, y: 0 });
    expect(pointerPush2D(500, 0, 0, 0, 100, 30)).toEqual({ x: 0, y: 0 });
  });

  it("returns zero displacement exactly at the cursor (no divide-by-zero)", () => {
    expect(pointerPush2D(40, 40, 40, 40, 100, 30)).toEqual({ x: 0, y: 0 });
  });

  it("pushes directly away from the cursor when within radius", () => {
    // distance 50, radius 100 -> falloff 0.5 -> push 15 along +x
    const push = pointerPush2D(50, 0, 0, 0, 100, 30);
    expect(push.x).toBeCloseTo(15);
    expect(push.y).toBeCloseTo(0);
  });

  it("pushes harder the closer the particle is to the cursor", () => {
    const near = pointerPush2D(20, 0, 0, 0, 100, 30);
    const far = pointerPush2D(80, 0, 0, 0, 100, 30);
    expect(near.x).toBeGreaterThan(far.x);
  });
});

describe("relaxToward", () => {
  it("moves the current value toward the target", () => {
    const next = relaxToward(0, 10, 0.016, 4);
    expect(next).toBeGreaterThan(0);
    expect(next).toBeLessThan(10);
  });

  it("never overshoots the target, even with a huge time step", () => {
    expect(relaxToward(0, 10, 100, 4)).toBeLessThanOrEqual(10);
    expect(relaxToward(10, 0, 100, 4)).toBeGreaterThanOrEqual(0);
  });

  it("stays at the target when already there", () => {
    expect(relaxToward(7, 7, 0.016, 4)).toBe(7);
  });
});
