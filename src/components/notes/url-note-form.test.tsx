import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { UrlNoteForm } from "./url-note-form";

function reply(ok: boolean, body: unknown, status = ok ? 201 : 400) {
  return { ok, status, json: async () => body };
}

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchMock = vi.fn();
  global.fetch = fetchMock as never;
});

describe("UrlNoteForm", () => {
  it("posts the link and hands the created note back", async () => {
    const note = { _id: "n1", title: "example.com", status: "processing", sourceType: "url" };
    fetchMock.mockResolvedValue(reply(true, { note }));
    const onAdded = vi.fn();
    render(<UrlNoteForm onAdded={onAdded} />);

    const input = screen.getByLabelText(/web address/i);
    fireEvent.change(input, { target: { value: "https://example.com/article" } });
    fireEvent.click(screen.getByRole("button", { name: /add link/i }));

    await waitFor(() => expect(onAdded).toHaveBeenCalledWith(note));
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/notes/url",
      expect.objectContaining({ method: "POST", body: JSON.stringify({ url: "https://example.com/article" }) }),
    );
    expect(input).toHaveValue("");
  });

  it("adds https:// when the scheme is missing", async () => {
    fetchMock.mockResolvedValue(reply(true, { note: { _id: "n1" } }));
    render(<UrlNoteForm onAdded={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/web address/i), { target: { value: "example.com/page" } });
    fireEvent.click(screen.getByRole("button", { name: /add link/i }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(fetchMock.mock.calls[0][1].body).toBe(JSON.stringify({ url: "https://example.com/page" }));
  });

  it("shows the server's message for a blocked address and keeps the input", async () => {
    fetchMock.mockResolvedValue(
      reply(false, { error: { code: "URL_BLOCKED", message: "That address can't be fetched." } }),
    );
    const onAdded = vi.fn();
    render(<UrlNoteForm onAdded={onAdded} />);
    const input = screen.getByLabelText(/web address/i);
    fireEvent.change(input, { target: { value: "http://127.0.0.1" } });
    fireEvent.click(screen.getByRole("button", { name: /add link/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent("That address can't be fetched.");
    expect(onAdded).not.toHaveBeenCalled();
    expect(input).toHaveValue("http://127.0.0.1");
  });

  it("a 429 shows the limit notice with the reset time", async () => {
    const resetAt = new Date(Date.now() + 30 * 60_000).toISOString();
    fetchMock.mockResolvedValue(
      reply(false, { error: { code: "RATE_LIMITED", message: "You've added a lot of links.", retryAfterSeconds: 1800, resetAt } }, 429),
    );
    render(<UrlNoteForm onAdded={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/web address/i), { target: { value: "https://example.com" } });
    fireEvent.click(screen.getByRole("button", { name: /add link/i }));
    const status = await screen.findByRole("status");
    expect(status).toHaveTextContent(/^You've added a lot of links\. Try again after .+ \(in 30 minutes\)\.$/);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("does not submit an empty address", () => {
    render(<UrlNoteForm onAdded={vi.fn()} />);
    expect(screen.getByRole("button", { name: /add link/i })).toBeDisabled();
  });

  it("shows a generic message when the request itself fails", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    render(<UrlNoteForm onAdded={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/web address/i), { target: { value: "https://example.com" } });
    fireEvent.click(screen.getByRole("button", { name: /add link/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/couldn't add that link/i);
  });
});
