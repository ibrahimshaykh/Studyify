import { describe, it, expect } from "vitest";
import { layerRotation } from "./layer-rotation";

describe("layerRotation", () => {
  it("leaves an unrotated page alone", () => {
    expect(layerRotation(0)).toBe("");
  });

  it("turns the unrotated text layer onto the drawn page, as pdf.js's viewer CSS does", () => {
    expect(layerRotation(90)).toBe("rotate(90deg) translateY(-100%)");
    expect(layerRotation(180)).toBe("rotate(180deg) translate(-100%, -100%)");
    expect(layerRotation(270)).toBe("rotate(270deg) translateX(-100%)");
  });

  it("normalises angles outside 0–359", () => {
    expect(layerRotation(-90)).toBe(layerRotation(270));
    expect(layerRotation(450)).toBe(layerRotation(90));
    expect(layerRotation(360)).toBe("");
  });
});
