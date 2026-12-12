import { describe, it, expect } from "vitest";
import { extractTxtSegments } from "./txt";

describe("extractTxtSegments", () => {
  it("returns one none-kind segment", () => {
    expect(extractTxtSegments(Buffer.from("Hello, notes!", "utf-8"))).toEqual([
      { text: "Hello, notes!", loc: { kind: "none", label: "" } },
    ]);
  });
  it("drops empty-after-normalize content", () => {
    expect(extractTxtSegments(Buffer.from(" \u0000\n "))).toEqual([]);
  });
});
