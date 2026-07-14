import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { Sidebar } from "./sidebar";

describe("Sidebar", () => {
  it("renders links to every core section", () => {
    render(<Sidebar />);
    ["Dashboard", "Notes", "Chat", "Summaries", "Quizzes", "Analytics"].forEach(
      (label) => {
        expect(screen.getByRole("link", { name: label })).toBeInTheDocument();
      }
    );
  });
});
