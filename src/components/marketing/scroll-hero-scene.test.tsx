import { describe, expect, it } from "vitest";
import { resolveAccentColors, scrollProgressToRotation } from "./scroll-hero-scene";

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
