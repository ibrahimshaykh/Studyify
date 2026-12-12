import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";

const replace = vi.fn();
let search = "";
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace, push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/chat",
  useSearchParams: () => new URLSearchParams(search),
}));

import { clearCache } from "@/lib/client-cache";
import ChatPage from "./page";

const CONV = "507f1f77bcf86cd799439011";
const NOTE_READY = "507f1f77bcf86cd799439012";
const NOTE_BUSY = "507f1f77bcf86cd799439013";

function sse(chunks: object[]): Response {
  const text = chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") + "data: [DONE]\n\n";
  return new Response(text, { headers: { "content-type": "text/event-stream", "x-vercel-ai-ui-message-stream": "v1" } });
}

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  clearCache();
  replace.mockReset();
  search = "";
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/chat/conversations") return Response.json({ conversations: [] });
    if (url === "/api/chat/models")
      return Response.json({
        models: [
          { id: "llama-3.1-8b-instant", label: "Llama 3.1 8B", provider: "groq", available: true },
          { id: "llama-3.3-70b-versatile", label: "Llama 3.3 70B", provider: "groq", available: true },
        ],
      });
    if (url.startsWith("/api/notes?"))
      return Response.json({
        notes: [
          { _id: NOTE_READY, title: "Biology", status: "ready" },
          { _id: NOTE_BUSY, title: "Still processing", status: "processing" },
        ],
        page: 1,
        hasMore: false,
      });
    if (url === "/api/chat" && init?.method === "POST")
      return sse([
        { type: "start" },
        { type: "data-conversation", data: { conversationId: CONV, title: "What is mitosis?" } },
        { type: "data-citations", data: [] },
        { type: "text-start", id: "t1" },
        { type: "text-delta", id: "t1", delta: "Answer." },
        { type: "text-end", id: "t1" },
        { type: "finish" },
      ]);
    return new Response("not found", { status: 404 });
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Chat page", () => {
  it("sends the notes chosen in the scope picker (ready notes only) as noteIds, then adopts the new conversation", async () => {
    render(<ChatPage />);
    const scope = await screen.findByRole("button", { name: /note scope/i });
    fireEvent.click(scope);
    const listbox = await screen.findByRole("listbox", { name: /notes/i });
    expect(within(listbox).queryByRole("option", { name: "Still processing" })).not.toBeInTheDocument();
    fireEvent.click(within(listbox).getByRole("option", { name: "Biology" }));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(scope).toHaveTextContent("1 note");

    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "What is mitosis?" } });
    fireEvent.click(screen.getByRole("button", { name: /send/i }));

    await screen.findByText("Answer.");
    const call = fetchMock.mock.calls.find(([url]) => url === "/api/chat")!;
    expect(JSON.parse(call[1].body as string)).toStrictEqual({
      message: { id: expect.any(String), role: "user", parts: [{ type: "text", text: "What is mitosis?" }] },
      noteIds: [NOTE_READY],
      model: "llama-3.1-8b-instant",
    });
    await waitFor(() => expect(replace).toHaveBeenCalledWith(`?c=${CONV}`, { scroll: false }));
    // the new conversation shows up in the sidebar
    expect(screen.getAllByRole("button", { name: "What is mitosis?" }).length).toBeGreaterThan(0);
  });
});
