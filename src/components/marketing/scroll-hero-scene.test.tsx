import { describe, expect, it } from "vitest";
import { featureCardWindow, resolveAccentColors, scrollProgressToGalaxyOpacity } from "./scroll-hero-scene";

describe("featureCardWindow", () => {
  it("gives each card an equal slice of the remaining scroll range", () => {
    const first = featureCardWindow(0, 4, 0.2);
    const second = featureCardWindow(1, 4, 0.2);
    expect(first.windowSize).toBeCloseTo(0.2);
    expect(second.windowSize).toBeCloseTo(0.2);
  });

  it("starts the first card's window exactly at sectionStart", () => {
    expect(featureCardWindow(0, 4, 0.2).windowStart).toBeCloseTo(0.2);
  });

  it("places each successive card's window right after the previous one's", () => {
    const first = featureCardWindow(0, 4, 0.2);
    const second = featureCardWindow(1, 4, 0.2);
    expect(second.windowStart).toBeCloseTo(first.windowStart + first.windowSize);
  });

  it("ends the last card's window at scroll progress 1", () => {
    const last = featureCardWindow(3, 4, 0.2);
    expect(last.windowStart + last.windowSize).toBeCloseTo(1);
  });
});

describe("scrollProgressToGalaxyOpacity", () => {
  it("stays fully opaque through the main scroll journey", () => {
    expect(scrollProgressToGalaxyOpacity(0)).toBe(1);
    expect(scrollProgressToGalaxyOpacity(0.5)).toBe(1);
    expect(scrollProgressToGalaxyOpacity(0.88)).toBe(1);
  });

  it("starts fading once the closing stretch begins", () => {
    expect(scrollProgressToGalaxyOpacity(0.92)).toBeLessThan(1);
    expect(scrollProgressToGalaxyOpacity(0.92)).toBeGreaterThan(0);
  });

  it("reaches fully transparent at the end of the scroll", () => {
    expect(scrollProgressToGalaxyOpacity(1)).toBeCloseTo(0);
  });

  it("fades monotonically through the closing stretch", () => {
    const earlier = scrollProgressToGalaxyOpacity(0.9);
    const later = scrollProgressToGalaxyOpacity(0.97);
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
