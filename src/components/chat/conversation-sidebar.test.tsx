import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { ConversationSidebar } from "./conversation-sidebar";

const conversations = [
  { _id: "c1", title: "Mitosis", updatedAt: "2026-12-01T00:00:00Z" },
  { _id: "c2", title: "\u0641\u0648\u062a\u0648\u0633\u06cc\u0646\u062a\u06be\u06cc\u0633\u0633", updatedAt: "2026-12-02T00:00:00Z" },
];

function renderSidebar(overrides: Partial<Parameters<typeof ConversationSidebar>[0]> = {}) {
  const props = { conversations, activeId: "c1", onSelect: vi.fn(), onNew: vi.fn(), onDelete: vi.fn(), ...overrides };
  render(<ConversationSidebar {...props} />);
  return props;
}

describe("ConversationSidebar", () => {
  it("lists conversations in a labelled nav, marking the active one", () => {
    renderSidebar();
    expect(screen.getByRole("navigation", { name: "Conversations" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Mitosis" })).toHaveAttribute("aria-current", "true");
    const other = screen.getByRole("button", { name: conversations[1].title });
    expect(other).not.toHaveAttribute("aria-current");
    expect(other).toHaveAttribute("dir", "auto");
  });

  it("selects, starts a new chat and deletes", () => {
    const { onSelect, onNew, onDelete } = renderSidebar();
    fireEvent.click(screen.getByRole("button", { name: conversations[1].title }));
    expect(onSelect).toHaveBeenCalledWith("c2");
    fireEvent.click(screen.getByRole("button", { name: "New chat" }));
    expect(onNew).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Delete Mitosis" }));
    expect(onDelete).toHaveBeenCalledWith("c1");
  });

  it("shows skeleton rows only while the first load is pending", () => {
    const { container } = render(
      <ConversationSidebar conversations={[]} activeId={null} onSelect={vi.fn()} onNew={vi.fn()} onDelete={vi.fn()} loading />,
    );
    expect(container.querySelectorAll(".animate-pulse").length).toBeGreaterThan(0);
  });
});
