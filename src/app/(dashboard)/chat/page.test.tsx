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
const NOTE_GONE = "507f1f77bcf86cd799439014";

let notesFail = false;
let savedNoteIds: string[] = [];

function sse(chunks: object[]): Response {
  const text = chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") + "data: [DONE]\n\n";
  return new Response(text, { headers: { "content-type": "text/event-stream", "x-vercel-ai-ui-message-stream": "v1" } });
}

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  clearCache();
  replace.mockReset();
  search = "";
  notesFail = false;
  savedNoteIds = [];
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/chat/conversations") return Response.json({ conversations: [] });
    if (url === "/api/chat/models")
      return Response.json({
        models: [
          { id: "llama-3.1-8b-instant", label: "Llama 3.1 8B", provider: "groq", available: true },
          { id: "llama-3.3-70b-versatile", label: "Llama 3.3 70B", provider: "groq", available: true },
        ],
      });
    if (url === `/api/chat/conversations/${CONV}`)
      return Response.json({ conversation: { _id: CONV, title: "Saved", noteIds: savedNoteIds }, messages: [] });
    if (url.startsWith("/api/notes?") && notesFail) return Response.json({ error: { code: "X", message: "down" } }, { status: 500 });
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

  async function sendFromSavedConversation() {
    const box = screen.getByLabelText("Message");
    await waitFor(() => expect(box).toBeEnabled());
    await screen.findByRole("button", { name: /note scope: 1 note$/i });
    fireEvent.change(box, { target: { value: "Scoped question" } });
    fireEvent.click(screen.getByRole("button", { name: /send/i }));
    await screen.findByText("Answer.");
    const call = fetchMock.mock.calls.find(([url]) => url === "/api/chat")!;
    return JSON.parse(call[1].body as string);
  }

  it("a failed /api/notes load leaves the saved scope untouched: the request still carries the original noteIds", async () => {
    search = `c=${CONV}`;
    savedNoteIds = [NOTE_READY];
    notesFail = true;
    render(<ChatPage />);
    const body = await sendFromSavedConversation();
    expect(body.conversationId).toBe(CONV);
    expect(body.noteIds).toEqual([NOTE_READY]);

    // the picker says so inline and can retry; the selection is unchanged
    fireEvent.click(screen.getByRole("button", { name: /note scope/i }));
    expect(screen.getByText(/couldn't load notes/i)).toBeInTheDocument();
    notesFail = false;
    fireEvent.click(screen.getByRole("button", { name: /retry/i }));
    expect(await screen.findByRole("option", { name: "Biology" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("button", { name: /note scope/i })).toHaveTextContent("1 note");
  });

  it("a selected note missing from the fetched list is still sent (shown as unavailable)", async () => {
    search = `c=${CONV}`;
    savedNoteIds = [NOTE_GONE];
    render(<ChatPage />);
    await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => String(url).startsWith("/api/notes?"))).toBe(true));
    const body = await sendFromSavedConversation();
    expect(body.noteIds).toEqual([NOTE_GONE]);
    fireEvent.click(screen.getByRole("button", { name: /note scope/i }));
    expect(await screen.findByText("1 note unavailable")).toBeInTheDocument();
  });

  it("All notes sends noteIds: []", async () => {
    render(<ChatPage />);
    await screen.findByRole("button", { name: /note scope: all notes/i });
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Anything" } });
    fireEvent.click(screen.getByRole("button", { name: /send/i }));
    await screen.findByText("Answer.");
    const call = fetchMock.mock.calls.find(([url]) => url === "/api/chat")!;
    expect(JSON.parse(call[1].body as string).noteIds).toEqual([]);
  });

  it("a conversation loaded with a saved scope, switched to All notes by the user, sends noteIds: [] to clear it", async () => {
    search = `c=${CONV}`;
    savedNoteIds = [NOTE_READY];
    render(<ChatPage />);
    const box = screen.getByLabelText("Message");
    await waitFor(() => expect(box).toBeEnabled());
    const scope = await screen.findByRole("button", { name: /note scope: 1 note$/i });
    fireEvent.click(scope);
    await screen.findByRole("option", { name: "Biology" });
    fireEvent.click(screen.getByRole("option", { name: "All notes" }));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(scope).toHaveTextContent("All notes");

    fireEvent.change(box, { target: { value: "Widen please" } });
    fireEvent.click(screen.getByRole("button", { name: /send/i }));
    await screen.findByText("Answer.");
    const body = JSON.parse(fetchMock.mock.calls.find(([url]) => url === "/api/chat")![1].body as string);
    expect(body.conversationId).toBe(CONV);
    expect(body.noteIds).toEqual([]);
  });
});
