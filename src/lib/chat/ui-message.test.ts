import { describe, it, expect } from "vitest";
import { textOf, type StudyifyUIMessage } from "./ui-message";

describe("textOf", () => {
  it("joins the text parts and ignores every other part type", () => {
    const message: StudyifyUIMessage = {
      id: "m1",
      role: "assistant",
      parts: [
        { type: "data-citations", data: [] },
        { type: "reasoning", text: "thinking..." },
        { type: "text", text: "Mitosis " },
        { type: "step-start" },
        { type: "text", text: "is cell division." },
      ],
    };
    expect(textOf(message)).toBe("Mitosis is cell division.");
  });

  it("returns an empty string when there are no text parts", () => {
    expect(textOf({ id: "m2", role: "assistant", parts: [] })).toBe("");
  });
});
