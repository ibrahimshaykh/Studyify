import { describe, expect, it } from "vitest";
import {
  resolveAccentColors,
  scrollProgressToBurstScale,
  scrollProgressToExitOffset,
  scrollProgressToRecedeScale,
  scrollProgressToRotation,
} from "./scroll-hero-scene";

describe("scrollProgressToExitOffset", () => {
  it("keeps the jellyfish in place through the main scroll journey", () => {
    expect(scrollProgressToExitOffset(0)).toBe(0);
    expect(scrollProgressToExitOffset(0.5)).toBe(0);
    expect(scrollProgressToExitOffset(0.88)).toBe(0);
  });

  it("starts lifting once the closing stretch begins", () => {
    expect(scrollProgressToExitOffset(0.92)).toBeGreaterThan(0);
  });

  it("accelerates (ease-in) rather than rising linearly", () => {
    const early = scrollProgressToExitOffset(0.91);
    const late = scrollProgressToExitOffset(0.97) - scrollProgressToExitOffset(0.94);
    expect(late).toBeGreaterThan(early);
  });

  it("reaches its full off-screen distance at the end of the scroll", () => {
    expect(scrollProgressToExitOffset(1)).toBeCloseTo(11);
  });
});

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

describe("resolveAccentColors", () => {
  it("returns light-theme accent hexes for 'light'", () => {
    expect(resolveAccentColors("light")).toEqual({ from: "#ec4899", to: "#f97316" });
  });

  it("returns dark-theme accent hexes for 'dark'", () => {
    expect(resolveAccentColors("dark")).toEqual({ from: "#f472b6", to: "#fb923c" });
  });

  it("defaults to dark-theme hexes for undefined/unknown theme", () => {
    expect(resolveAccentColors(undefined)).toEqual({ from: "#f472b6", to: "#fb923c" });
    expect(resolveAccentColors("system")).toEqual({ from: "#f472b6", to: "#fb923c" });
  });

  it("returns colors that differ between light and dark", () => {
    const light = resolveAccentColors("light");
    const dark = resolveAccentColors("dark");
    expect(light.from).not.toBe(dark.from);
    expect(light.to).not.toBe(dark.to);
  });
});

describe("scrollProgressToBurstScale", () => {
  it("returns the resting scale (1) at progress 0", () => {
    expect(scrollProgressToBurstScale(0)).toBeCloseTo(1);
  });

  it("spikes above the resting scale near a burst point (progress 0.33)", () => {
    expect(scrollProgressToBurstScale(0.33)).toBeGreaterThan(1.03);
  });

  it("returns to the resting scale between burst points (progress 0.5)", () => {
    expect(scrollProgressToBurstScale(0.5)).toBeCloseTo(1, 1);
  });

  it("spikes again near the second burst point (progress 0.66)", () => {
    expect(scrollProgressToBurstScale(0.66)).toBeGreaterThan(1.03);
  });
});

describe("scrollProgressToRecedeScale", () => {
  it("returns the resting scale (1) at progress 0", () => {
    expect(scrollProgressToRecedeScale(0)).toBeCloseTo(1);
  });

  it("dips below the resting scale near a recede point (progress 0.35)", () => {
    expect(scrollProgressToRecedeScale(0.35)).toBeLessThan(0.9);
  });

  it("returns to the resting scale between recede points (progress 0.45)", () => {
    expect(scrollProgressToRecedeScale(0.45)).toBeCloseTo(1, 1);
  });

  it("dips again near the last recede point (progress 0.95)", () => {
    expect(scrollProgressToRecedeScale(0.95)).toBeLessThan(0.9);
  });
});
