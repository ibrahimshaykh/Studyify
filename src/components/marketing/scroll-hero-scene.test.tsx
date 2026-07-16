import { describe, expect, it } from "vitest";
import { scrollProgressToRotation } from "./scroll-hero-scene";

describe("scrollProgressToRotation", () => {
  it("maps scroll progress 0 to 0 radians", () => {
    expect(scrollProgressToRotation(0)).toBe(0);
  });

  it("maps scroll progress 1 to a full 2*PI rotation", () => {
    expect(scrollProgressToRotation(1)).toBeCloseTo(Math.PI * 2);
  });

  it("maps scroll progress 0.5 to a half rotation", () => {
    expect(scrollProgressToRotation(0.5)).toBeCloseTo(Math.PI);
  });
});
