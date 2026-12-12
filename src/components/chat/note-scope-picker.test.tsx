import { describe, it, expect, vi } from "vitest";
import { useState } from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import { NoteScopePicker, MAX_SCOPE_NOTES } from "./note-scope-picker";

const notes = [
  { id: "n1", title: "Biology" },
  { id: "n2", title: "Chemistry" },
  { id: "n3", title: "Physics" },
];

function Harness({ onChange = vi.fn(), initial = [] as string[], list = notes }) {
  const [selected, setSelected] = useState<string[]>(initial);
  return (
    <NoteScopePicker
      notes={list}
      selected={selected}
      onChange={(ids) => {
        onChange(ids);
        setSelected(ids);
      }}
    />
  );
}

const trigger = () => screen.getByRole("button", { name: /note scope/i });

describe("NoteScopePicker", () => {
  it("defaults to All notes", () => {
    render(<Harness />);
    expect(trigger()).toHaveTextContent("All notes");
    fireEvent.click(trigger());
    expect(screen.getByRole("listbox")).toHaveAttribute("aria-multiselectable", "true");
    expect(screen.getByRole("option", { name: "All notes" })).toHaveAttribute("aria-selected", "true");
  });

  it("toggles notes into the selection, shows the count, and All notes clears it", () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    fireEvent.click(trigger());
    fireEvent.click(screen.getByRole("option", { name: "Biology" }));
    expect(onChange).toHaveBeenLastCalledWith(["n1"]);
    fireEvent.click(screen.getByRole("option", { name: "Physics" }));
    expect(onChange).toHaveBeenLastCalledWith(["n1", "n3"]);
    // multi-select stays open while picking
    expect(screen.getByRole("listbox")).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Physics" })).toHaveAttribute("aria-selected", "true");
    expect(trigger()).toHaveTextContent("2 notes");

    fireEvent.click(screen.getByRole("option", { name: "Biology" }));
    expect(onChange).toHaveBeenLastCalledWith(["n3"]);
    expect(trigger()).toHaveTextContent("1 note");

    fireEvent.click(screen.getByRole("option", { name: "All notes" }));
    expect(onChange).toHaveBeenLastCalledWith([]);
    expect(trigger()).toHaveTextContent("All notes");
  });

  it("supports arrow keys, Home/End and Escape (focus returns to the trigger)", () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    fireEvent.click(trigger());
    const options = screen.getAllByRole("option");
    expect(options[0]).toHaveFocus();
    fireEvent.keyDown(options[0], { key: "ArrowDown" });
    expect(options[1]).toHaveFocus();
    fireEvent.keyDown(options[1], { key: "ArrowDown" });
    expect(options[2]).toHaveFocus();
    fireEvent.keyDown(options[2], { key: "ArrowUp" });
    expect(options[1]).toHaveFocus();
    fireEvent.keyDown(options[1], { key: "End" });
    expect(options[3]).toHaveFocus();
    fireEvent.keyDown(options[3], { key: "ArrowDown" });
    expect(options[0]).toHaveFocus(); // wraps
    fireEvent.keyDown(options[0], { key: "Home" });
    expect(options[0]).toHaveFocus();
    fireEvent.keyDown(options[0], { key: "Escape" });
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(trigger()).toHaveFocus();
    expect(onChange).not.toHaveBeenCalled();
  });

  it(`caps the selection at ${MAX_SCOPE_NOTES} notes`, () => {
    const many = Array.from({ length: MAX_SCOPE_NOTES + 1 }, (_, i) => ({ id: `n${i}`, title: `Note ${i}` }));
    render(<Harness list={many} initial={many.slice(0, MAX_SCOPE_NOTES).map((n) => n.id)} />);
    fireEvent.click(trigger());
    expect(screen.getByRole("option", { name: `Note ${MAX_SCOPE_NOTES}` })).toHaveAttribute("aria-disabled", "true");
    expect(trigger()).toHaveTextContent(`${MAX_SCOPE_NOTES} notes`);
  });

  it("keeps selected ids that have no fetched name, counting them as unavailable", () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} initial={["n1", "gone1", "gone2"]} />);
    expect(trigger()).toHaveTextContent("3 notes");
    fireEvent.click(trigger());
    expect(screen.getByText("2 notes unavailable")).toBeInTheDocument();
    // toggling a known note keeps the unavailable ids in the selection
    fireEvent.click(screen.getByRole("option", { name: "Chemistry" }));
    expect(onChange).toHaveBeenLastCalledWith(["n1", "gone1", "gone2", "n2"]);
  });

  it("singular unavailable label", () => {
    render(<Harness initial={["gone1"]} />);
    fireEvent.click(trigger());
    expect(screen.getByText("1 note unavailable")).toBeInTheDocument();
  });

  it("when the notes list fails to load: shows an inline error with Retry and leaves the selection alone", () => {
    const onRetry = vi.fn();
    const onChange = vi.fn();
    render(<NoteScopePicker notes={[]} selected={["n1"]} onChange={onChange} status="error" onRetry={onRetry} />);
    expect(trigger()).toHaveTextContent("1 note");
    fireEvent.click(trigger());
    expect(screen.getByText(/couldn't load notes/i)).toBeInTheDocument();
    expect(screen.queryByText(/unavailable/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /retry/i }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("says notes are loading while the list loads", () => {
    render(<NoteScopePicker notes={[]} selected={[]} onChange={vi.fn()} status="loading" />);
    fireEvent.click(trigger());
    expect(screen.getByText(/loading notes/i)).toBeInTheDocument();
  });

  it("says when there are no ready notes yet", () => {
    render(<Harness list={[]} />);
    fireEvent.click(trigger());
    expect(screen.getByText(/no ready notes/i)).toBeInTheDocument();
  });
});
