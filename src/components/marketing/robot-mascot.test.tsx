import { describe, expect, it } from "vitest";
import { pointerToEyeOffset } from "./robot-mascot";

describe("pointerToEyeOffset", () => {
  it("returns zero offset when the pointer is exactly at the eye center", () => {
    expect(pointerToEyeOffset(100, 100, 100, 100, 6)).toEqual({ x: 0, y: 0 });
  });

  it("points toward the pointer when it's within the clamp radius", () => {
    const offset = pointerToEyeOffset(103, 100, 100, 100, 6);
    expect(offset.x).toBeCloseTo(3);
    expect(offset.y).toBeCloseTo(0);
  });

  it("clamps the offset to maxOffset when the pointer is far away", () => {
    const offset = pointerToEyeOffset(1000, 100, 100, 100, 6);
    expect(Math.hypot(offset.x, offset.y)).toBeCloseTo(6);
  });
});
