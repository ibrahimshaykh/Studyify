import { describe, it, expect } from "vitest";
import { extractTxtText } from "./txt";

describe("extractTxtText", () => {
  it("decodes a UTF-8 buffer to a string", () => {
    const result = extractTxtText(Buffer.from("Hello, notes!", "utf-8"));
    expect(result).toBe("Hello, notes!");
  });
});
