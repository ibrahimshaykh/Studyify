import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { QuizTaker } from "./quiz-taker";

const mcqs = [
  { question: "2+2?", options: ["3", "4", "5", "6"], correctIndex: 1, explanation: "Basic math." },
  { question: "Capital of France?", options: ["London", "Paris", "Berlin"], correctIndex: 1, explanation: "" },
];

describe("QuizTaker", () => {
  it("scores answered questions correctly on submit", () => {
    render(<QuizTaker mcqs={mcqs} onExit={() => {}} />);

    fireEvent.click(screen.getByText("4")); // correct for Q1
    fireEvent.click(screen.getByText("Berlin")); // wrong for Q2
    fireEvent.click(screen.getByRole("button", { name: /submit/i }));

    expect(screen.getByText(/1 \/ 2/)).toBeInTheDocument();
  });

  it("locks in answers after submit (options become disabled)", () => {
    render(<QuizTaker mcqs={mcqs} onExit={() => {}} />);
    fireEvent.click(screen.getByText("4"));
    fireEvent.click(screen.getByRole("button", { name: /submit/i }));

    const option = screen.getByText("4").closest("button");
    expect(option).toBeDisabled();
  });

  it("resets state on retake", () => {
    render(<QuizTaker mcqs={mcqs} onExit={() => {}} />);
    fireEvent.click(screen.getByText("4"));
    fireEvent.click(screen.getByRole("button", { name: /submit/i }));
    fireEvent.click(screen.getByRole("button", { name: /retake/i }));

    expect(screen.queryByText(/1 \/ 2/)).not.toBeInTheDocument();
    const option = screen.getByText("4").closest("button");
    expect(option).not.toBeDisabled();
  });

  it("renders SAQ questions and their model answers for review", () => {
    const saqs = [{ question: "Explain photosynthesis.", answer: "Plants convert light into energy." }];
    render(<QuizTaker mcqs={mcqs} saqs={saqs} onExit={() => {}} />);

    expect(screen.getByText(/short answer questions/i)).toBeInTheDocument();
    expect(screen.getByText("Explain photosynthesis.")).toBeInTheDocument();
    expect(screen.getByText("Plants convert light into energy.")).toBeInTheDocument();
  });

  it("does not render the SAQ section when no saqs are provided", () => {
    render(<QuizTaker mcqs={mcqs} onExit={() => {}} />);
    expect(screen.queryByText(/short answer questions/i)).not.toBeInTheDocument();
  });

  it("persists the attempt on submit and surfaces a retry notice when saving fails", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error("network down"));
    vi.stubGlobal("fetch", fetchMock);
    try {
      render(<QuizTaker quizId="quiz1" mcqs={mcqs} onExit={() => {}} />);
      fireEvent.click(screen.getByText("4"));
      fireEvent.click(screen.getByRole("button", { name: /submit/i }));

      expect(await screen.findByText(/couldn't be saved/i)).toBeInTheDocument();
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/quizzes/quiz1",
        expect.objectContaining({ method: "PATCH" })
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
