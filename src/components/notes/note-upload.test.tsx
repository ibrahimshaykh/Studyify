import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { NoteUpload } from "./note-upload";

describe("NoteUpload", () => {
  it("uploads the selected file and calls onUploaded with the result", async () => {
    const onUploaded = vi.fn();
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ note: { _id: "1", title: "lecture.pdf", status: "processing" } }),
    }) as never;

    render(<NoteUpload onUploaded={onUploaded} />);

    const file = new File(["pdf bytes"], "lecture.pdf", { type: "application/pdf" });
    const input = screen.getByLabelText(/upload a note/i);
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => expect(onUploaded).toHaveBeenCalledWith({
      _id: "1",
      title: "lecture.pdf",
      status: "processing",
    }));

    expect(global.fetch).toHaveBeenCalledWith(
      "/api/notes",
      expect.objectContaining({ method: "POST" })
    );
  });

  it("shows the server's error message when the upload fails", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: false,
      json: async () => ({ message: "Files must be 50MB or smaller." }),
    }) as never;

    render(<NoteUpload onUploaded={vi.fn()} />);

    const file = new File(["x"], "huge.pdf", { type: "application/pdf" });
    const input = screen.getByLabelText(/upload a note/i);
    fireEvent.change(input, { target: { files: [file] } });

    expect(await screen.findByText("Files must be 50MB or smaller.")).toBeInTheDocument();
  });
});
