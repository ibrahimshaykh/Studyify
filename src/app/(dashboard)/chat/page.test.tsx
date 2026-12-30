import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";

const replace = vi.fn();
let search = "";
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace, push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/chat",
  useSearchParams: () => new URLSearchParams(search),
}));

// The real panel draws PDFs with pdfjs-dist; here it only shows which citation it was opened with.
vi.mock("@/components/chat/source-panel", () => ({
  default: ({ citation, onClose }: { citation: { id: string }; onClose: () => void }) => (
    <aside aria-label="Source">
      Showing {citation.id}
      <button type="button" onClick={onClose}>
        Close source
      </button>
    </aside>
  ),
}));

import { clearCache } from "@/lib/client-cache";
import ChatPage from "./page";

const CONV = "507f1f77bcf86cd799439011";
const NOTE_READY = "507f1f77bcf86cd799439012";
const NOTE_BUSY = "507f1f77bcf86cd799439013";
const NOTE_GONE = "507f1f77bcf86cd799439014";

let notesFail = false;
let savedNoteIds: string[] = [];
let savedMessages: object[] = [];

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
  savedMessages = [];
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/chat/conversations") return Response.json({ conversations: [] });
    if (url === "/api/chat/models")
      return Response.json({
        models: [
          {
            id: "qwen-3.8-27b",
            label: "Qwen (fast responses)",
            description: "Quick answers for everyday questions",
            provider: "groq",
            available: true,
          },
          {
            id: "gpt-oss-120b",
            label: "GPT (deeper analysis)",
            description: "Slower, more thorough explanations",
            provider: "groq",
            available: true,
          },
        ],
      });
    if (url === `/api/chat/conversations/${CONV}`)
      return Response.json({ conversation: { _id: CONV, title: "Saved", noteIds: savedNoteIds }, messages: savedMessages });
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
      model: "qwen-3.8-27b",
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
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

  it("model limit: the notice offers the other model; switching selects it and frees Retry, which uses it", async () => {
    const resetAt = new Date(Date.now() + 10 * 60_000).toISOString();
    const base = fetchMock.getMockImplementation() as (url: string, init?: RequestInit) => Promise<Response>;
    let chatPosts = 0;
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === "/api/chat" && init?.method === "POST" && ++chatPosts === 1)
        return sse([
          { type: "start" },
          { type: "data-conversation", data: { conversationId: CONV, title: "Hi" } },
          { type: "data-citations", data: [] },
          {
            type: "data-rate-limit",
            data: { scope: "model", modelId: "qwen-3.8-27b", modelLabel: "Qwen (fast responses)", retryAfterSeconds: 600, resetAt },
            transient: true,
          },
          { type: "error", errorText: "Limit reached." },
        ]);
      return base(url, init);
    });
    render(<ChatPage />);
    await screen.findByRole("button", { name: /note scope: all notes/i });
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Hi" } });
    fireEvent.click(screen.getByRole("button", { name: /send/i }));

    const notice = await screen.findByText(/^Limit reached for Qwen \(fast responses\)\. Try again after/);
    const status = notice.closest("[role=status]") as HTMLElement;
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    const retry = within(status).getByRole("button", { name: "Retry" });
    expect(retry).toBeDisabled();

    fireEvent.click(within(status).getByRole("button", { name: "switch to GPT (deeper analysis)" }));
    expect(screen.getByRole("button", { name: "Model" })).toHaveTextContent("GPT (deeper analysis)");
    expect(retry).toBeEnabled();
    expect(within(status).queryByRole("button", { name: /switch to/ })).not.toBeInTheDocument();

    fireEvent.click(retry);
    await screen.findByText("Answer.");
    const posts = fetchMock.mock.calls.filter(([url]) => url === "/api/chat");
    expect(JSON.parse(posts[1][1].body as string).model).toBe("gpt-oss-120b");
  });

  describe("daily allowance", () => {
    const resetAt = new Date(Date.now() + 5 * 3_600_000).toISOString();
    const usageOf = (fastUsed: number, deepUsed: number) => [
      { modelId: "qwen-3.8-27b", label: "Qwen (fast responses)", used: fastUsed, allowance: 50_000, resetAt },
      { modelId: "gpt-oss-120b", label: "GPT (deeper analysis)", used: deepUsed, allowance: 25_000, resetAt },
    ];
    function serveUsage(models: object[]) {
      const base = fetchMock.getMockImplementation() as (url: string, init?: RequestInit) => Promise<Response>;
      fetchMock.mockImplementation(async (url: string, init?: RequestInit) =>
        url.startsWith("/api/chat/usage") ? Response.json({ models }) : base(url, init),
      );
    }

    it("the meter shows the selected model's usage and follows the model picker", async () => {
      serveUsage(usageOf(12_400, 2_000));
      render(<ChatPage />);
      const bar = await screen.findByRole("progressbar", { name: "Qwen (fast responses) tokens used today" });
      expect(bar).toHaveAttribute("aria-valuenow", "12400");
      expect(bar).toHaveAttribute("aria-valuemax", "50000");
      fireEvent.click(screen.getByRole("button", { name: "Model" }));
      fireEvent.click(screen.getByRole("option", { name: /GPT \(deeper analysis\)/ }));
      expect(await screen.findByRole("progressbar", { name: "GPT (deeper analysis) tokens used today" })).toHaveAttribute(
        "aria-valuenow",
        "2000",
      );
    });

    it("used up: the input shows the allowance notice and only Send is blocked; the switch offer re-enables it", async () => {
      serveUsage(usageOf(50_000, 100));
      render(<ChatPage />);
      const notice = await screen.findByText(/^You've used today's allowance for Qwen \(fast responses\)\. It resets at/);
      const status = notice.closest("[role=status]") as HTMLElement;
      expect(screen.getByRole("button", { name: /send/i })).toBeDisabled();
      expect(screen.getByLabelText("Message")).toBeEnabled();
      expect(screen.getByRole("button", { name: "Model" })).toBeEnabled();
      fireEvent.click(within(status).getByRole("button", { name: "switch to GPT (deeper analysis)" }));
      expect(screen.getByRole("button", { name: "Model" })).toHaveTextContent("GPT (deeper analysis)");
      await waitFor(() => expect(screen.getByRole("button", { name: /send/i })).toBeEnabled());
      expect(screen.queryByText(/today's allowance/)).not.toBeInTheDocument();
    });

    it("used up: the model picker stays usable; picking the other model re-enables sending", async () => {
      serveUsage(usageOf(50_000, 100));
      render(<ChatPage />);
      await screen.findByText(/^You've used today's allowance for Qwen/);
      fireEvent.click(screen.getByRole("button", { name: "Model" }));
      fireEvent.click(screen.getByRole("option", { name: /GPT \(deeper analysis\)/ }));
      await waitFor(() => expect(screen.getByRole("button", { name: /send/i })).toBeEnabled());
      expect(screen.queryByText(/today's allowance/)).not.toBeInTheDocument();
      // Back to the used-up model: sending is blocked again.
      fireEvent.click(screen.getByRole("button", { name: "Model" }));
      fireEvent.click(screen.getByRole("option", { name: /Qwen \(fast responses\)/ }));
      await waitFor(() => expect(screen.getByRole("button", { name: /send/i })).toBeDisabled());
    });

    it("no switch offer when the other model is used up too", async () => {
      serveUsage(usageOf(50_000, 25_000));
      render(<ChatPage />);
      const notice = await screen.findByText(/^You've used today's allowance for Qwen/);
      expect(within(notice.closest("[role=status]") as HTMLElement).queryByRole("button", { name: /switch to/ })).toBeNull();
    });

    it("a reply's data-usage part moves the meter; a 429 ALLOWANCE_REACHED fills it and shows one notice", async () => {
      serveUsage(usageOf(49_000, 0));
      const base = fetchMock.getMockImplementation() as (url: string, init?: RequestInit) => Promise<Response>;
      let posts = 0;
      fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
        if (url === "/api/chat" && init?.method === "POST" && ++posts === 1)
          return sse([
            { type: "start" },
            { type: "data-conversation", data: { conversationId: CONV, title: "Hi" } },
            { type: "data-citations", data: [] },
            { type: "text-start", id: "t1" },
            { type: "text-delta", id: "t1", delta: "Answer." },
            { type: "text-end", id: "t1" },
            { type: "data-usage", data: usageOf(49_500, 0)[0], transient: true },
            { type: "finish" },
          ]);
        if (url === "/api/chat" && init?.method === "POST")
          return Response.json(
            {
              error: {
                code: "ALLOWANCE_REACHED",
                message: "You've used today's allowance for Qwen (fast responses).",
                modelId: "qwen-3.8-27b",
                modelLabel: "Qwen (fast responses)",
                used: 50_200,
                allowance: 50_000,
                resetAt,
                retryAfterSeconds: 18_000,
                alternative: { modelId: "gpt-oss-120b", modelLabel: "GPT (deeper analysis)" },
              },
            },
            { status: 429 },
          );
        return base(url, init);
      });
      render(<ChatPage />);
      await screen.findByRole("progressbar");
      fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Hi" } });
      fireEvent.click(screen.getByRole("button", { name: /send/i }));
      await screen.findByText("Answer.");
      await waitFor(() => expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "49500"));

      fireEvent.change(screen.getByLabelText("Message"), { target: { value: "More" } });
      fireEvent.click(screen.getByRole("button", { name: /send/i }));
      await waitFor(() => expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "50000"));
      expect(screen.getAllByText(/today's allowance for Qwen/)).toHaveLength(1);
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });
  });

  it("the model picker shows each model's helper line from /api/chat/models", async () => {
    render(<ChatPage />);
    const picker = await screen.findByRole("button", { name: "Model" });
    await waitFor(() => expect(picker).toHaveTextContent("Qwen (fast responses)"));
    fireEvent.click(picker);
    const list = screen.getByRole("listbox", { name: "Models" });
    expect(within(list).getByText("Quick answers for everyday questions")).toBeInTheDocument();
    expect(within(list).getByText("Slower, more thorough explanations")).toBeInTheDocument();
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

describe("PDF source panel", () => {
  const pdfCite = { id: "S1", noteId: NOTE_READY, sourceName: "Biology.pdf", locLabel: "p. 2", snippet: "Mitosis…", score: 0.9, page: { start: 2, end: 2 } };

  async function openSaved() {
    search = `c=${CONV}`;
    savedMessages = [
      { id: "u1", role: "user", parts: [{ type: "text", text: "What is mitosis?" }] },
      { id: "a1", role: "assistant", parts: [{ type: "data-citations", data: [pdfCite] }, { type: "text", text: "Cell division [S1]." }] },
    ];
    render(<ChatPage />);
    const chip = await screen.findByRole("button", { name: /^Source S1/ });
    fireEvent.click(chip);
    expect(await screen.findByRole("complementary", { name: "Source" })).toHaveTextContent("Showing S1");
    return chip;
  }

  it("opens the panel when a PDF citation is clicked", async () => {
    await openSaved();
  });

  it("closing returns focus to the clicked chip", async () => {
    const chip = await openSaved();
    fireEvent.click(screen.getByRole("button", { name: "Close source" }));
    expect(screen.queryByRole("complementary", { name: "Source" })).not.toBeInTheDocument();
    expect(chip).toHaveFocus();
  });

  it("with a source open, the conversation list moves into the Chats drawer below 2xl", async () => {
    const list = () => screen.getByRole("navigation", { name: "Conversations" });
    search = `c=${CONV}`;
    await openSaved();
    expect(list()).toHaveClass("hidden", "2xl:flex");
    expect(list()).not.toHaveClass("md:flex");
    expect(screen.getByRole("button", { name: "Chats" })).toHaveClass("2xl:hidden");
    fireEvent.click(screen.getByRole("button", { name: "Close source" }));
    expect(list()).toHaveClass("md:flex");
  });

  it("closes the panel when a new chat starts", async () => {
    await openSaved();
    fireEvent.click(screen.getAllByRole("button", { name: "New chat" })[0]);
    await waitFor(() => expect(screen.queryByRole("complementary", { name: "Source" })).not.toBeInTheDocument());
  });
});

// Production a11y pass, 2026-12-20: /chat was the only dashboard page without a level-1 heading.
describe("ChatPage heading", () => {
  it("has a level-1 heading for screen readers", async () => {
    render(<ChatPage />);
    expect(await screen.findByRole("heading", { level: 1, name: "Chat" })).toBeInTheDocument();
  });
});
