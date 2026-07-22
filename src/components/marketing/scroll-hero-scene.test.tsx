import { describe, expect, it } from "vitest";
import { resolveAccentColors, scrollProgressToGalaxyOpacity } from "./scroll-hero-scene";

describe("scrollProgressToGalaxyOpacity", () => {
  it("stays fully opaque through the main scroll journey", () => {
    expect(scrollProgressToGalaxyOpacity(0)).toBe(1);
    expect(scrollProgressToGalaxyOpacity(0.5)).toBe(1);
    expect(scrollProgressToGalaxyOpacity(0.72)).toBe(1);
  });

  it("starts fading once the closing stretch begins", () => {
    expect(scrollProgressToGalaxyOpacity(0.8)).toBeLessThan(1);
    expect(scrollProgressToGalaxyOpacity(0.8)).toBeGreaterThan(0);
  });

  it("reaches fully transparent before the very end so the CTA lands on black", () => {
    expect(scrollProgressToGalaxyOpacity(0.92)).toBeCloseTo(0);
    expect(scrollProgressToGalaxyOpacity(1)).toBeCloseTo(0);
  });

  it("fades monotonically through the closing stretch", () => {
    const earlier = scrollProgressToGalaxyOpacity(0.76);
    const later = scrollProgressToGalaxyOpacity(0.88);
    expect(later).toBeLessThan(earlier);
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
