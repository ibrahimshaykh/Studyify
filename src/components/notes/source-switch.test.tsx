import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { SourceSwitch } from "./source-switch";

describe("SourceSwitch", () => {
  it("marks the active source and reports clicks on the other one", () => {
    const onChange = vi.fn();
    render(<SourceSwitch value="file" onChange={onChange} />);

    expect(screen.getByRole("radio", { name: "File" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("radio", { name: "Web URL" })).toHaveAttribute("aria-checked", "false");

    fireEvent.click(screen.getByRole("radio", { name: "Web URL" }));
    expect(onChange).toHaveBeenCalledWith("url");
  });

  it("moves between options with the arrow keys", () => {
    const onChange = vi.fn();
    render(<SourceSwitch value="url" onChange={onChange} />);
    fireEvent.keyDown(screen.getByRole("radio", { name: "Web URL" }), { key: "ArrowLeft" });
    expect(onChange).toHaveBeenCalledWith("file");
  });
});
