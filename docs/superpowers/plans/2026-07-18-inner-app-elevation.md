# Inner-App Elevation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix five content/UX gaps found in the 2026-07-17/18 audit — sparse dashboard, missing chat model picker, quiz-attempt data not surfaced in Analytics, over-frosted header, and truncated summaries with no expand.

**Architecture:** Follow the codebase's existing layering exactly: API routes stay thin and call functions in `src/lib/analytics/` (or a new `src/lib/dashboard/`); pages are client components that `fetch()` their own route on mount, matching every existing inner page (notes, chat, quizzes, summaries, analytics). No new dependencies.

**Tech Stack:** Next.js App Router, Mongoose (MongoDB), React (client components), Vitest + Testing Library, Tailwind CSS v4.

## Global Constraints

- Never name a Mongoose schema field `model` — collides with `Document.model()`. (Already followed elsewhere; not touched by this plan, just noted.)
- Client components that use hooks (`useState`, `useEffect`) must have `"use client"` as the first line of the file.
- Follow existing test conventions exactly: `vi.mock` the model/lib modules a route or function depends on; mock Mongoose calls (`findOne`, `findById`, `aggregate`) to resolve directly (no `.lean()`/`.sort()` chaining in mocks) by passing sort/projection as `findOne(filter, projection, options)` arguments instead of chaining.
- No changes to the marketing/landing pages, auth screens, or the sidebar's translucency — out of scope per the spec.
- No server-side persistence of the chat model preference — it's a per-conversation UI state only.

---

### Task 1: De-frost the dashboard header

**Files:**
- Modify: `src/app/(dashboard)/layout.tsx`

**Interfaces:** None — pure CSS change, no new exports or props.

- [ ] **Step 1: Change the header background**

In `src/app/(dashboard)/layout.tsx`, find this line:

```tsx
        <header className="sticky top-0 z-10 flex items-center justify-end gap-3 border-b border-border/60 bg-background/80 p-4 backdrop-blur-sm">
```

Replace it with:

```tsx
        <header className="sticky top-0 z-10 flex items-center justify-end gap-3 border-b border-border/60 bg-background p-4">
```

This drops the `/80` opacity and `backdrop-blur-sm` so the header is a flat, opaque match for the page background instead of a frosted-glass strip. The sidebar's own translucency (`bg-sidebar/70`, in `src/components/layout/sidebar.tsx`) is untouched.

- [ ] **Step 2: Verify visually**

Run: `npm run dev` (if not already running), open `http://localhost:3000/dashboard` while signed in, and confirm the header bar is now a solid flat color instead of a translucent frosted strip.

- [ ] **Step 3: Commit**

```bash
git add "src/app/(dashboard)/layout.tsx"
git commit -m "fix: de-frost the dashboard header to a flat theme-matched bar"
```

---

### Task 2: Summary card inline expand/collapse

**Files:**
- Modify: `src/components/summaries/summary-card.tsx`
- Modify: `src/components/summaries/summary-card.test.tsx`

**Interfaces:**
- Produces: no new props on `SummaryCard` — purely internal `expanded` state. Callers (`src/app/(dashboard)/summaries/page.tsx`) are unaffected.

- [ ] **Step 1: Write the failing tests**

Add these two tests to the end of the `describe("SummaryCard", ...)` block in `src/components/summaries/summary-card.test.tsx` (before the final closing `});`):

```tsx
  it("shows a Show more toggle for long content and expands/collapses the full text", () => {
    const longContent = "Sentence number here. ".repeat(20); // > 200 chars
    render(
      <SummaryCard
        summary={{ ...summary, content: longContent }}
        onDownloadPdf={vi.fn()}
        onDownloadCsv={vi.fn()}
        onDelete={vi.fn()}
        onRegenerate={vi.fn()}
      />
    );

    const toggle = screen.getByRole("button", { name: /show more/i });
    const paragraph = screen.getByText(longContent);
    expect(paragraph.className).toContain("line-clamp-3");

    fireEvent.click(toggle);
    expect(screen.getByRole("button", { name: /show less/i })).toBeInTheDocument();
    expect(paragraph.className).not.toContain("line-clamp-3");

    fireEvent.click(screen.getByRole("button", { name: /show less/i }));
    expect(screen.getByRole("button", { name: /show more/i })).toBeInTheDocument();
  });

  it("does not render a Show more toggle for short content", () => {
    render(
      <SummaryCard
        summary={summary}
        onDownloadPdf={vi.fn()}
        onDownloadCsv={vi.fn()}
        onDelete={vi.fn()}
        onRegenerate={vi.fn()}
      />
    );
    expect(screen.queryByRole("button", { name: /show more/i })).not.toBeInTheDocument();
  });
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run src/components/summaries/summary-card.test.tsx`
Expected: FAIL — no "Show more" button exists yet.

- [ ] **Step 3: Implement the expand/collapse**

Replace the full contents of `src/components/summaries/summary-card.tsx` with:

```tsx
"use client";

import { useState } from "react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type Summary = {
  _id: string;
  noteId: string;
  noteName?: string;
  content: string;
  updatedAt: string;
  truncated?: boolean;
};

// Roughly the point past which 3 clamped lines start hiding real content —
// used to decide whether the expand toggle is worth showing at all.
const CLAMP_THRESHOLD_CHARS = 200;

export function SummaryCard({
  summary,
  onDownloadPdf,
  onDownloadCsv,
  onDelete,
  onRegenerate,
  isRegenerating = false,
}: {
  summary: Summary;
  onDownloadPdf: (summary: Summary) => void;
  onDownloadCsv: (summary: Summary) => void;
  onDelete: (id: string) => void;
  onRegenerate: (noteId: string) => void;
  isRegenerating?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const isLong = summary.content.length > CLAMP_THRESHOLD_CHARS;

  return (
    <Card className="group relative flex flex-col gap-2 overflow-hidden p-4 transition-transform duration-200 hover:-translate-y-0.5">
      <span
        aria-hidden="true"
        className="absolute inset-x-0 top-0 h-0.5 bg-accent-gradient opacity-0 transition-opacity duration-200 group-hover:opacity-100"
      />
      <div className="flex items-center justify-between">
        <h3 className="font-medium">{summary.noteName ?? "Untitled note"}</h3>
        <Button variant="ghost" size="sm" onClick={() => onDelete(summary._id)}>
          Delete
        </Button>
      </div>
      {summary.truncated && (
        <p className="text-xs text-muted-foreground">
          Note: source was long; this summary covers the first part.
        </p>
      )}
      <p
        className={cn(
          "text-sm text-muted-foreground whitespace-pre-wrap",
          !expanded && "line-clamp-3"
        )}
      >
        {summary.content}
      </p>
      {isLong && (
        <button
          type="button"
          onClick={() => setExpanded((current) => !current)}
          className="self-start text-xs font-medium text-accent-from hover:underline"
        >
          {expanded ? "Show less" : "Show more"}
        </button>
      )}
      <div className="flex gap-2">
        <Button size="sm" onClick={() => onDownloadPdf(summary)}>
          Download PDF
        </Button>
        <Button size="sm" variant="outline" onClick={() => onDownloadCsv(summary)}>
          Download CSV
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={isRegenerating}
          onClick={() => onRegenerate(summary.noteId)}
        >
          {isRegenerating ? "Regenerating…" : "Regenerate"}
        </Button>
      </div>
    </Card>
  );
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run src/components/summaries/summary-card.test.tsx`
Expected: PASS (5 tests: the 3 original + 2 new).

- [ ] **Step 5: Commit**

```bash
git add src/components/summaries/summary-card.tsx src/components/summaries/summary-card.test.tsx
git commit -m "feat: inline expand/collapse for long summaries instead of silent truncation"
```

---

### Task 3: Chat model picker

**Files:**
- Modify: `src/components/chat/chat-input.tsx`
- Create: `src/components/chat/chat-input.test.tsx`
- Modify: `src/app/(dashboard)/chat/page.tsx`

**Interfaces:**
- Produces: `ChatInput` gains props `models: { id: string; label: string }[]`, `selectedModel: string`, `onModelChange: (id: string) => void`. These are new required props — `ChatPage` (this task) is the only current caller, updated in Step 5.

- [ ] **Step 1: Write the failing test**

Create `src/components/chat/chat-input.test.tsx`:

```tsx
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { ChatInput } from "./chat-input";

const models = [
  { id: "llama-3.1-8b-instant", label: "Llama 3.1 8B" },
  { id: "llama-3.3-70b-versatile", label: "Llama 3.3 70B" },
];

describe("ChatInput", () => {
  it("sends the typed message and calls onSend", () => {
    const onSend = vi.fn();
    render(
      <ChatInput
        onSend={onSend}
        disabled={false}
        models={models}
        selectedModel={models[0].id}
        onModelChange={vi.fn()}
      />
    );
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Hello" } });
    fireEvent.click(screen.getByRole("button", { name: /send/i }));
    expect(onSend).toHaveBeenCalledWith("Hello");
  });

  it("renders every model as an option and shows the selected one", () => {
    render(
      <ChatInput
        onSend={vi.fn()}
        disabled={false}
        models={models}
        selectedModel="llama-3.3-70b-versatile"
        onModelChange={vi.fn()}
      />
    );
    const select = screen.getByLabelText("Model") as HTMLSelectElement;
    expect(select.value).toBe("llama-3.3-70b-versatile");
    expect(screen.getByRole("option", { name: "Llama 3.1 8B" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Llama 3.3 70B" })).toBeInTheDocument();
  });

  it("calls onModelChange when a different model is picked", () => {
    const onModelChange = vi.fn();
    render(
      <ChatInput
        onSend={vi.fn()}
        disabled={false}
        models={models}
        selectedModel={models[0].id}
        onModelChange={onModelChange}
      />
    );
    fireEvent.change(screen.getByLabelText("Model"), {
      target: { value: "llama-3.3-70b-versatile" },
    });
    expect(onModelChange).toHaveBeenCalledWith("llama-3.3-70b-versatile");
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run src/components/chat/chat-input.test.tsx`
Expected: FAIL — `ChatInput` doesn't accept `models`/`selectedModel`/`onModelChange` yet, and there's no "Model" labeled control.

- [ ] **Step 3: Implement the model picker in ChatInput**

Replace the full contents of `src/components/chat/chat-input.tsx` with:

```tsx
"use client";

import { useState } from "react";
import { SendHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";

export function ChatInput({
  onSend,
  disabled,
  models,
  selectedModel,
  onModelChange,
}: {
  onSend: (message: string) => void;
  disabled: boolean;
  models: { id: string; label: string }[];
  selectedModel: string;
  onModelChange: (id: string) => void;
}) {
  const [value, setValue] = useState("");

  function handleSend() {
    const trimmed = value.trim();
    if (!trimmed) return;
    onSend(trimmed);
    setValue("");
  }

  return (
    <div className="flex flex-col gap-2 rounded-2xl border border-border bg-card/60 p-2 backdrop-blur-md transition-colors duration-200 focus-within:border-accent-from/60">
      <div className="flex items-end gap-2">
        <label htmlFor="chat-message" className="sr-only">
          Message
        </label>
        <textarea
          id="chat-message"
          aria-label="Message"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              handleSend();
            }
          }}
          disabled={disabled}
          placeholder="Ask about your notes…"
          className="flex-1 resize-none bg-transparent p-2 text-sm placeholder:text-muted-foreground focus:outline-none"
          rows={2}
        />
        <Button
          onClick={handleSend}
          disabled={disabled}
          className="bg-accent-gradient text-white hover:opacity-90"
        >
          <SendHorizontal aria-hidden="true" className="h-4 w-4" />
          Send
        </Button>
      </div>
      <div className="flex items-center gap-2 px-1">
        <label htmlFor="chat-model" className="sr-only">
          Model
        </label>
        <select
          id="chat-model"
          aria-label="Model"
          value={selectedModel}
          disabled={disabled}
          onChange={(e) => onModelChange(e.target.value)}
          className="h-8 rounded-lg border border-border bg-card/60 px-2 text-xs text-foreground focus:outline-none focus:border-accent-from/60"
        >
          {models.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run src/components/chat/chat-input.test.tsx`
Expected: PASS (3 tests).

- [ ] **Step 5: Wire model fetching and state into ChatPage**

In `src/app/(dashboard)/chat/page.tsx`, make these changes:

Add a `ModelInfo` type and change the model-related state, replacing:

```tsx
type ConversationSummary = { _id: string; title: string; updatedAt: string };

const DEFAULT_MODEL = "llama-3.1-8b-instant";

export default function ChatPage() {
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [sending, setSending] = useState(false);

  const loadConversations = useCallback(async () => {
    const res = await fetch("/api/chat/conversations");
    const body = await res.json();
    setConversations(body.conversations ?? []);
  }, []);

  useEffect(() => {
    loadConversations();
  }, [loadConversations]);
```

with:

```tsx
type ConversationSummary = { _id: string; title: string; updatedAt: string };
type ModelInfo = { id: string; label: string; provider: string; available: boolean };

const DEFAULT_MODEL = "llama-3.1-8b-instant";

export default function ChatPage() {
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [sending, setSending] = useState(false);
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [selectedModel, setSelectedModel] = useState(DEFAULT_MODEL);

  const loadConversations = useCallback(async () => {
    const res = await fetch("/api/chat/conversations");
    const body = await res.json();
    setConversations(body.conversations ?? []);
  }, []);

  useEffect(() => {
    loadConversations();
  }, [loadConversations]);

  useEffect(() => {
    fetch("/api/chat/models")
      .then((res) => res.json())
      .then((body) => {
        const list: ModelInfo[] = body.models ?? [];
        setModels(list);
        if (list.length > 0 && !list.some((m) => m.id === DEFAULT_MODEL)) {
          setSelectedModel(list[0].id);
        }
      })
      .catch(() => {});
  }, []);
```

Next, change `startNewConversation` to reset the model back to the default, replacing:

```tsx
  function startNewConversation() {
    setActiveId(null);
    setMessages([]);
  }
```

with:

```tsx
  function startNewConversation() {
    setActiveId(null);
    setMessages([]);
    setSelectedModel(models.some((m) => m.id === DEFAULT_MODEL) ? DEFAULT_MODEL : (models[0]?.id ?? DEFAULT_MODEL));
  }
```

Next, use `selectedModel` instead of the hardcoded constant in `sendMessage`, replacing:

```tsx
    const res = await fetch("/api/chat/send", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ conversationId: activeId, model: DEFAULT_MODEL, content }),
    });
```

with:

```tsx
    const res = await fetch("/api/chat/send", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ conversationId: activeId, model: selectedModel, content }),
    });
```

Finally, pass the new props to `ChatInput`, replacing:

```tsx
        <ChatInput onSend={sendMessage} disabled={sending} />
```

with:

```tsx
        <ChatInput
          onSend={sendMessage}
          disabled={sending}
          models={models.map((m) => ({ id: m.id, label: m.label }))}
          selectedModel={selectedModel}
          onModelChange={setSelectedModel}
        />
```

- [ ] **Step 6: Manually verify in the browser**

Run: `npm run dev` (if not already running), sign in, go to `/chat`, confirm a model dropdown appears next to Send, defaults to "Llama 3.1 8B", and switching it changes what's sent (check the Network tab's `/api/chat/send` request body after sending a message with a non-default model selected).

- [ ] **Step 7: Commit**

```bash
git add src/components/chat/chat-input.tsx src/components/chat/chat-input.test.tsx "src/app/(dashboard)/chat/page.tsx"
git commit -m "feat: add chat model picker wired to /api/chat/models"
```

---

### Task 4: `getMostRecentActivity` lib function

**Files:**
- Create: `src/lib/dashboard/recent-activity.ts`
- Create: `src/lib/dashboard/recent-activity.test.ts`

**Interfaces:**
- Consumes: `Note.findOne`, `Note.findById`, `Conversation.findOne`, `Summary.findOne`, `Quiz.findOne` from the existing models in `src/models/*.model.ts`.
- Produces: `getMostRecentActivity(userId: string): Promise<{ kind: "note" | "chat" | "summary" | "quiz"; title: string; href: string } | null>` — consumed by Task 5's API route.

- [ ] **Step 1: Write the failing tests**

Create `src/lib/dashboard/recent-activity.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach } from "vitest";

const noteFindOneMock = vi.fn();
const noteFindByIdMock = vi.fn();
vi.mock("@/models/note.model", () => ({
  Note: {
    findOne: (...args: unknown[]) => noteFindOneMock(...args),
    findById: (...args: unknown[]) => noteFindByIdMock(...args),
  },
}));

const conversationFindOneMock = vi.fn();
vi.mock("@/models/conversation.model", () => ({
  Conversation: { findOne: (...args: unknown[]) => conversationFindOneMock(...args) },
}));

const summaryFindOneMock = vi.fn();
vi.mock("@/models/summary.model", () => ({
  Summary: { findOne: (...args: unknown[]) => summaryFindOneMock(...args) },
}));

const quizFindOneMock = vi.fn();
vi.mock("@/models/quiz.model", () => ({
  Quiz: { findOne: (...args: unknown[]) => quizFindOneMock(...args) },
}));

import { getMostRecentActivity } from "./recent-activity";

describe("getMostRecentActivity", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns null when the user has no data at all", async () => {
    noteFindOneMock.mockResolvedValue(null);
    conversationFindOneMock.mockResolvedValue(null);
    summaryFindOneMock.mockResolvedValue(null);
    quizFindOneMock.mockResolvedValue(null);

    const result = await getMostRecentActivity("user_123");
    expect(result).toBeNull();
  });

  it("picks the single most recently updated item across all four kinds", async () => {
    noteFindOneMock.mockResolvedValue({ title: "Week 1", updatedAt: new Date("2026-03-01") });
    conversationFindOneMock.mockResolvedValue({ title: "Chat about X", updatedAt: new Date("2026-03-10") });
    summaryFindOneMock.mockResolvedValue({ noteId: "note_1", updatedAt: new Date("2026-03-05") });
    quizFindOneMock.mockResolvedValue({ noteId: "note_2", updatedAt: new Date("2026-03-02") });

    const result = await getMostRecentActivity("user_123");

    expect(result).toEqual({ kind: "chat", title: "Chat about X", href: "/chat" });
  });

  it("looks up the note title for summary/quiz kinds, since those don't carry their own title", async () => {
    noteFindOneMock.mockResolvedValue(null);
    conversationFindOneMock.mockResolvedValue(null);
    summaryFindOneMock.mockResolvedValue(null);
    quizFindOneMock.mockResolvedValue({ noteId: "note_2", updatedAt: new Date("2026-03-02") });
    noteFindByIdMock.mockResolvedValue({ title: "Week 2" });

    const result = await getMostRecentActivity("user_123");

    expect(result).toEqual({ kind: "quiz", title: "Week 2", href: "/quizzes" });
    expect(noteFindByIdMock).toHaveBeenCalledWith("note_2", "title");
  });

  it("scopes every query to the given userId", async () => {
    noteFindOneMock.mockResolvedValue(null);
    conversationFindOneMock.mockResolvedValue(null);
    summaryFindOneMock.mockResolvedValue(null);
    quizFindOneMock.mockResolvedValue(null);

    await getMostRecentActivity("user_123");

    expect(noteFindOneMock).toHaveBeenCalledWith({ userId: "user_123" }, expect.any(String), expect.any(Object));
    expect(conversationFindOneMock).toHaveBeenCalledWith({ userId: "user_123" }, expect.any(String), expect.any(Object));
    expect(summaryFindOneMock).toHaveBeenCalledWith({ userId: "user_123" }, expect.any(String), expect.any(Object));
    expect(quizFindOneMock).toHaveBeenCalledWith({ userId: "user_123" }, expect.any(String), expect.any(Object));
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run src/lib/dashboard/recent-activity.test.ts`
Expected: FAIL — the module doesn't exist yet.

- [ ] **Step 3: Implement `getMostRecentActivity`**

Create `src/lib/dashboard/recent-activity.ts`:

```ts
import { Note } from "@/models/note.model";
import { Conversation } from "@/models/conversation.model";
import { Summary } from "@/models/summary.model";
import { Quiz } from "@/models/quiz.model";

type Kind = "note" | "chat" | "summary" | "quiz";

export type RecentActivity = { kind: Kind; title: string; href: string } | null;

const HREF_BY_KIND: Record<Kind, string> = {
  note: "/notes",
  chat: "/chat",
  summary: "/summaries",
  quiz: "/quizzes",
};

type Candidate = { kind: Kind; updatedAt: Date; title?: string; noteId?: string };

// The single most recently touched item across all four kinds of user
// activity -- what the dashboard's "Continue" card resumes. Summaries and
// quizzes don't carry their own display title (they reference a Note), so
// the winning candidate's title is looked up from its Note when needed.
export async function getMostRecentActivity(userId: string): Promise<RecentActivity> {
  const [note, conversation, summary, quiz] = await Promise.all([
    Note.findOne({ userId }, "title updatedAt", { sort: { updatedAt: -1 } }),
    Conversation.findOne({ userId }, "title updatedAt", { sort: { updatedAt: -1 } }),
    Summary.findOne({ userId }, "noteId updatedAt", { sort: { updatedAt: -1 } }),
    Quiz.findOne({ userId }, "noteId updatedAt", { sort: { updatedAt: -1 } }),
  ]);

  const candidates: Candidate[] = [];
  if (note) candidates.push({ kind: "note", updatedAt: note.updatedAt, title: note.title });
  if (conversation) candidates.push({ kind: "chat", updatedAt: conversation.updatedAt, title: conversation.title });
  if (summary) candidates.push({ kind: "summary", updatedAt: summary.updatedAt, noteId: String(summary.noteId) });
  if (quiz) candidates.push({ kind: "quiz", updatedAt: quiz.updatedAt, noteId: String(quiz.noteId) });

  if (candidates.length === 0) return null;

  candidates.sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
  const winner = candidates[0];

  let title = winner.title;
  if (!title && winner.noteId) {
    const relatedNote = await Note.findById(winner.noteId, "title");
    title = relatedNote?.title ?? "Untitled note";
  }

  return { kind: winner.kind, title: title ?? "Untitled", href: HREF_BY_KIND[winner.kind] };
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run src/lib/dashboard/recent-activity.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add src/lib/dashboard/recent-activity.ts src/lib/dashboard/recent-activity.test.ts
git commit -m "feat: add getMostRecentActivity for the dashboard's Continue card"
```

---

### Task 5: Dashboard summary API route

**Files:**
- Create: `src/app/api/dashboard/summary/route.ts`
- Create: `src/app/api/dashboard/summary/route.test.ts`

**Interfaces:**
- Consumes: `getMostRecentActivity` (Task 4), `getNoteStats`/`getConversationStats`/`getSummaryStats`/`getQuizStats`/`computeStreak` (existing, from `@/lib/analytics/aggregate` and `@/lib/analytics/streak`).
- Produces: `GET /api/dashboard/summary` returning `{ mostRecent: RecentActivity, streak: { current: number; longest: number } }` — consumed by Task 6's dashboard page.

- [ ] **Step 1: Write the failing tests**

Create `src/app/api/dashboard/summary/route.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@clerk/nextjs/server", () => ({ auth: vi.fn() }));
vi.mock("@/lib/db", () => ({ connectDB: vi.fn().mockResolvedValue(undefined) }));

const getMostRecentActivityMock = vi.fn();
vi.mock("@/lib/dashboard/recent-activity", () => ({
  getMostRecentActivity: (...args: unknown[]) => getMostRecentActivityMock(...args),
}));

vi.mock("@/lib/analytics/aggregate", () => ({
  getNoteStats: vi.fn(),
  getConversationStats: vi.fn(),
  getSummaryStats: vi.fn(),
  getQuizStats: vi.fn(),
}));

import { auth } from "@clerk/nextjs/server";
import {
  getNoteStats,
  getConversationStats,
  getSummaryStats,
  getQuizStats,
} from "@/lib/analytics/aggregate";
import { GET } from "./route";

describe("GET /api/dashboard/summary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(auth).mockResolvedValue({ userId: "user_123" } as never);
    getMostRecentActivityMock.mockResolvedValue({ kind: "chat", title: "Chat about X", href: "/chat" });
    vi.mocked(getNoteStats).mockResolvedValue({ count: 1, storageBytes: 100, daily: [], activeDays: ["2026-03-10"] });
    vi.mocked(getConversationStats).mockResolvedValue({ count: 1, messages: 2, daily: [], activeDays: ["2026-03-11"] });
    vi.mocked(getSummaryStats).mockResolvedValue({ count: 0, daily: [], activeDays: [] });
    vi.mocked(getQuizStats).mockResolvedValue({ count: 0, totalMcq: 0, totalSaq: 0, daily: [], activeDays: [] });
  });

  it("returns 401 when unauthenticated", async () => {
    vi.mocked(auth).mockResolvedValue({ userId: null } as never);
    const res = await GET();
    expect(res.status).toBe(401);
  });

  it("returns mostRecent and a computed streak", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const body = await res.json();

    expect(body.mostRecent).toEqual({ kind: "chat", title: "Chat about X", href: "/chat" });
    expect(body.streak).toEqual({ current: expect.any(Number), longest: expect.any(Number) });
  });

  it("scopes getMostRecentActivity and every aggregate call to the authenticated user", async () => {
    await GET();
    expect(getMostRecentActivityMock).toHaveBeenCalledWith("user_123");
    expect(getNoteStats).toHaveBeenCalledWith("user_123");
    expect(getConversationStats).toHaveBeenCalledWith("user_123");
    expect(getSummaryStats).toHaveBeenCalledWith("user_123");
    expect(getQuizStats).toHaveBeenCalledWith("user_123");
  });

  it("returns mostRecent: null when the user has no activity", async () => {
    getMostRecentActivityMock.mockResolvedValue(null);
    const res = await GET();
    const body = await res.json();
    expect(body.mostRecent).toBeNull();
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run src/app/api/dashboard/summary/route.test.ts`
Expected: FAIL — the route doesn't exist yet.

- [ ] **Step 3: Implement the route**

Create `src/app/api/dashboard/summary/route.ts`:

```ts
import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { connectDB } from "@/lib/db";
import { getMostRecentActivity } from "@/lib/dashboard/recent-activity";
import {
  getNoteStats,
  getConversationStats,
  getSummaryStats,
  getQuizStats,
} from "@/lib/analytics/aggregate";
import { computeStreak } from "@/lib/analytics/streak";

export async function GET() {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
  }

  await connectDB();

  const [mostRecent, notes, conversations, summaries, quizzes] = await Promise.all([
    getMostRecentActivity(userId),
    getNoteStats(userId),
    getConversationStats(userId),
    getSummaryStats(userId),
    getQuizStats(userId),
  ]);

  const allActiveDays = [
    ...notes.activeDays,
    ...conversations.activeDays,
    ...summaries.activeDays,
    ...quizzes.activeDays,
  ];
  const { current, longest } = computeStreak(allActiveDays);

  return NextResponse.json({ mostRecent, streak: { current, longest } });
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run src/app/api/dashboard/summary/route.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add src/app/api/dashboard/summary/route.ts src/app/api/dashboard/summary/route.test.ts
git commit -m "feat: add GET /api/dashboard/summary (most-recent activity + streak)"
```

---

### Task 6: Dashboard page — Continue card + streak strip

**Files:**
- Modify: `src/app/(dashboard)/dashboard/page.tsx`

**Interfaces:**
- Consumes: `GET /api/dashboard/summary` (Task 5) → `{ mostRecent: { kind, title, href } | null, streak: { current, longest } }`.
- Consumes: existing `StatTile` (`@/components/analytics/stat-tile`), `GlowCard` (`@/components/ui/glow-card`), `BorderBeam` (`@/components/magicui/border-beam`).

- [ ] **Step 1: Replace the dashboard page**

Replace the full contents of `src/app/(dashboard)/dashboard/page.tsx` with:

```tsx
"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  FileText,
  MessageSquare,
  Sparkles,
  BrainCircuit,
  BarChart3,
  ArrowRight,
} from "lucide-react";
import { AnimatedGradientText } from "@/components/magicui/animated-gradient-text";
import { BorderBeam } from "@/components/magicui/border-beam";
import { GlowCard } from "@/components/ui/glow-card";
import { StatTile } from "@/components/analytics/stat-tile";

const SECTIONS = [
  {
    href: "/notes",
    label: "Notes",
    icon: FileText,
    blurb: "Upload PDFs, images, or zips — Studify extracts and indexes the text.",
  },
  {
    href: "/chat",
    label: "Chat",
    icon: MessageSquare,
    blurb: "Ask questions over your own notes and get cited, grounded answers.",
  },
  {
    href: "/summaries",
    label: "Summaries",
    icon: Sparkles,
    blurb: "One-click summaries of long documents, exportable to PDF or CSV.",
  },
  {
    href: "/quizzes",
    label: "Quizzes",
    icon: BrainCircuit,
    blurb: "MCQ and short-answer quizzes generated from what you've uploaded.",
  },
  {
    href: "/analytics",
    label: "Analytics",
    icon: BarChart3,
    blurb: "Track your streak and activity, with an AI coach's take on progress.",
  },
];

const ICON_BY_KIND = {
  note: FileText,
  chat: MessageSquare,
  summary: Sparkles,
  quiz: BrainCircuit,
} as const;

const LABEL_BY_KIND = {
  note: "Continue with your note",
  chat: "Continue chatting about",
  summary: "Continue summarizing",
  quiz: "Continue your quiz on",
} as const;

type DashboardSummary = {
  mostRecent: { kind: "note" | "chat" | "summary" | "quiz"; title: string; href: string } | null;
  streak: { current: number; longest: number };
};

// Staggering the idle float keeps the grid from bobbing in lockstep -- each
// card drifts on its own beat, like a bloom of jellyfish holding position.
const FLOAT_STAGGER_S = 0.7;

export default function DashboardPage() {
  const [summary, setSummary] = useState<DashboardSummary | null>(null);

  useEffect(() => {
    fetch("/api/dashboard/summary")
      .then((res) => res.json())
      .then(setSummary)
      .catch(() => {});
  }, []);

  const ContinueIcon = summary?.mostRecent ? ICON_BY_KIND[summary.mostRecent.kind] : null;

  return (
    <div>
      <h1 className="text-3xl font-bold tracking-tight">
        Welcome back to <AnimatedGradientText>Studify</AnimatedGradientText>
      </h1>
      <p className="mt-2 text-muted-foreground">
        Pick up where you left off — everything runs on your own notes.
      </p>

      {summary?.mostRecent && ContinueIcon && (
        <Link href={summary.mostRecent.href} className="group mt-6 block">
          <GlowCard className="flex items-center justify-between gap-4 p-5">
            <div className="flex items-center gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-accent-gradient text-white">
                <ContinueIcon aria-hidden="true" className="h-5 w-5" />
              </span>
              <div>
                <p className="text-xs text-muted-foreground">{LABEL_BY_KIND[summary.mostRecent.kind]}</p>
                <p className="font-semibold">{summary.mostRecent.title}</p>
              </div>
            </div>
            <ArrowRight
              aria-hidden="true"
              className="h-5 w-5 shrink-0 text-muted-foreground transition-transform duration-200 group-hover:translate-x-1"
            />
            <BorderBeam />
          </GlowCard>
        </Link>
      )}

      {summary && (
        <div className="mt-4 grid grid-cols-2 gap-3">
          <StatTile label="Current streak" value={summary.streak.current} />
          <StatTile label="Longest streak" value={summary.streak.longest} />
        </div>
      )}

      <div className="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {SECTIONS.map(({ href, label, icon: Icon, blurb }, index) => (
          <Link key={href} href={href} className="group">
            {/* GlowCard carries the jellyfish physics: cursor-tracked border
                glow, squishy tilt toward the pointer, ripple on click, and a
                slow staggered idle float. */}
            <GlowCard className="p-5" float floatDelay={index * FLOAT_STAGGER_S}>
              <span
                aria-hidden="true"
                className="absolute inset-x-0 top-0 h-0.5 bg-accent-gradient opacity-0 transition-opacity duration-200 group-hover:opacity-100"
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_20%_0%,var(--color-accent-glow),transparent_55%)] opacity-0 transition-opacity duration-300 group-hover:opacity-40"
              />
              <Icon className="relative h-6 w-6 text-muted-foreground transition-all duration-200 group-hover:scale-110 group-hover:text-foreground" />
              <h2 className="relative mt-3 font-semibold">{label}</h2>
              <p className="relative mt-1 text-sm text-muted-foreground">{blurb}</p>
              {/* Beam colors come from --color-accent-from/-to, which flip
                  with the theme -- never hardcoded RGB. */}
              <BorderBeam />
            </GlowCard>
          </Link>
        ))}
      </div>
    </div>
  );
}
```

Note: the nav grid renders immediately regardless of the fetch, so the page never shows a full-page loading state — the Continue card and streak strip simply appear once the fetch resolves.

- [ ] **Step 2: Manually verify in the browser**

Run: `npm run dev` (if not already running). Sign in as an account with existing notes/chats/quizzes/summaries and confirm the Continue card shows the most recently touched item with a working link, and the streak tiles show real numbers. Then check a brand-new account (or one with zero activity) and confirm the Continue card and streak strip are simply absent, with the hero and nav grid rendering normally.

- [ ] **Step 3: Commit**

```bash
git add "src/app/(dashboard)/dashboard/page.tsx"
git commit -m "feat: dashboard Continue card + streak strip from /api/dashboard/summary"
```

---

### Task 7: `getQuizPerformance` aggregation

**Files:**
- Modify: `src/lib/analytics/aggregate.ts`
- Modify: `src/lib/analytics/aggregate.test.ts`

**Interfaces:**
- Consumes: `Quiz.aggregate` (existing model, already used by `getQuizStats` in the same file).
- Produces: `getQuizPerformance(userId: string): Promise<{ attemptsCount: number; averageScorePct: number; bestScorePct: number }>` — consumed by Task 8.

- [ ] **Step 1: Write the failing tests**

Add this `describe` block to the end of `src/lib/analytics/aggregate.test.ts` (before the final closing, alongside the existing `describe("getChunkStats", ...)`):

```ts
describe("getQuizPerformance", () => {
  beforeEach(() => vi.clearAllMocks());

  it("computes average and best score percentage across all attempts", async () => {
    quizAggregateMock.mockResolvedValue([
      { _id: null, attemptsCount: 3, averageScorePct: 66.66666, bestScorePct: 90 },
    ]);
    const { getQuizPerformance } = await import("./aggregate");
    const result = await getQuizPerformance("user_123");
    expect(result).toEqual({ attemptsCount: 3, averageScorePct: 67, bestScorePct: 90 });

    const pipeline = quizAggregateMock.mock.calls[0][0];
    expect(pipeline[0]).toEqual({ $match: { userId: "user_123" } });
    expect(JSON.stringify(pipeline)).toContain("attempts");
  });

  it("defaults to zeros when the user has no quiz attempts", async () => {
    quizAggregateMock.mockResolvedValue([]);
    const { getQuizPerformance } = await import("./aggregate");
    const result = await getQuizPerformance("user_123");
    expect(result).toEqual({ attemptsCount: 0, averageScorePct: 0, bestScorePct: 0 });
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run src/lib/analytics/aggregate.test.ts`
Expected: FAIL — `getQuizPerformance` is not exported yet.

- [ ] **Step 3: Implement `getQuizPerformance`**

Add this function to `src/lib/analytics/aggregate.ts`, after `getQuizStats` and before `getChunkStats`:

```ts
export async function getQuizPerformance(userId: string) {
  const [result] = await Quiz.aggregate([
    { $match: { userId } },
    { $unwind: "$attempts" },
    {
      $project: {
        pct: {
          $cond: [
            { $gt: ["$attempts.total", 0] },
            { $multiply: [{ $divide: ["$attempts.score", "$attempts.total"] }, 100] },
            0,
          ],
        },
      },
    },
    {
      $group: {
        _id: null,
        attemptsCount: { $sum: 1 },
        averageScorePct: { $avg: "$pct" },
        bestScorePct: { $max: "$pct" },
      },
    },
  ]);

  return {
    attemptsCount: result?.attemptsCount ?? 0,
    averageScorePct: result ? Math.round(result.averageScorePct) : 0,
    bestScorePct: result ? Math.round(result.bestScorePct) : 0,
  };
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run src/lib/analytics/aggregate.test.ts`
Expected: PASS (all existing tests plus the 2 new ones).

- [ ] **Step 5: Commit**

```bash
git add src/lib/analytics/aggregate.ts src/lib/analytics/aggregate.test.ts
git commit -m "feat: add getQuizPerformance (average/best score across quiz attempts)"
```

---

### Task 8: Surface quiz performance in Analytics

**Files:**
- Modify: `src/app/api/analytics/route.ts`
- Modify: `src/app/api/analytics/route.test.ts`
- Modify: `src/app/(dashboard)/analytics/page.tsx`

**Interfaces:**
- Consumes: `getQuizPerformance` (Task 7).
- Produces: `/api/analytics` response gains a `quizPerformance: { attemptsCount: number; averageScorePct: number; bestScorePct: number }` field.

- [ ] **Step 1: Write the failing test**

In `src/app/api/analytics/route.test.ts`, add `getQuizPerformance` to the existing mock and imports. Change:

```ts
vi.mock("@/lib/analytics/aggregate", () => ({
  getNoteStats: vi.fn(),
  getConversationStats: vi.fn(),
  getSummaryStats: vi.fn(),
  getQuizStats: vi.fn(),
  getChunkStats: vi.fn(),
}));

import { auth } from "@clerk/nextjs/server";
import {
  getNoteStats,
  getConversationStats,
  getSummaryStats,
  getQuizStats,
  getChunkStats,
} from "@/lib/analytics/aggregate";
```

to:

```ts
vi.mock("@/lib/analytics/aggregate", () => ({
  getNoteStats: vi.fn(),
  getConversationStats: vi.fn(),
  getSummaryStats: vi.fn(),
  getQuizStats: vi.fn(),
  getChunkStats: vi.fn(),
  getQuizPerformance: vi.fn(),
}));

import { auth } from "@clerk/nextjs/server";
import {
  getNoteStats,
  getConversationStats,
  getSummaryStats,
  getQuizStats,
  getChunkStats,
  getQuizPerformance,
} from "@/lib/analytics/aggregate";
```

Then, in the `beforeEach` block, add this line right after the existing `vi.mocked(getChunkStats).mockResolvedValue(...)` line:

```ts
    vi.mocked(getQuizPerformance).mockResolvedValue({ attemptsCount: 4, averageScorePct: 72, bestScorePct: 95 });
```

Finally, add this new test at the end of the `describe` block, right before the final closing `});`:

```ts
  it("includes quizPerformance from getQuizPerformance", async () => {
    const res = await GET();
    const body = await res.json();
    expect(body.quizPerformance).toEqual({ attemptsCount: 4, averageScorePct: 72, bestScorePct: 95 });
    expect(getQuizPerformance).toHaveBeenCalledWith("user_123");
  });
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run src/app/api/analytics/route.test.ts`
Expected: FAIL — `body.quizPerformance` is `undefined`.

- [ ] **Step 3: Add getQuizPerformance to the analytics route**

In `src/app/api/analytics/route.ts`, change the import:

```ts
import {
  getNoteStats,
  getConversationStats,
  getSummaryStats,
  getQuizStats,
  getChunkStats,
} from "@/lib/analytics/aggregate";
```

to:

```ts
import {
  getNoteStats,
  getConversationStats,
  getSummaryStats,
  getQuizStats,
  getChunkStats,
  getQuizPerformance,
} from "@/lib/analytics/aggregate";
```

Change the `Promise.all` call:

```ts
  const [notes, conversations, summaries, quizzes, chunks] = await Promise.all([
    getNoteStats(userId),
    getConversationStats(userId),
    getSummaryStats(userId),
    getQuizStats(userId),
    getChunkStats(userId),
  ]);
```

to:

```ts
  const [notes, conversations, summaries, quizzes, chunks, quizPerformance] = await Promise.all([
    getNoteStats(userId),
    getConversationStats(userId),
    getSummaryStats(userId),
    getQuizStats(userId),
    getChunkStats(userId),
    getQuizPerformance(userId),
  ]);
```

Finally, add `quizPerformance` to the returned JSON. Change:

```ts
    knowledge: { chunks: chunks.count, indexedNotes: chunks.indexedNotes },
    streak,
  });
```

to:

```ts
    knowledge: { chunks: chunks.count, indexedNotes: chunks.indexedNotes },
    streak,
    quizPerformance,
  });
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run src/app/api/analytics/route.test.ts`
Expected: PASS.

- [ ] **Step 5: Add the quiz-performance card to the Analytics page**

In `src/app/(dashboard)/analytics/page.tsx`, add `quizPerformance` to the `Analytics` type. Change:

```tsx
type Analytics = {
  totals: {
    notes: number;
    conversations: number;
    messages: number;
    summaries: number;
    quizzes: number;
    questions: number;
    chunks: number;
    storageBytes: number;
  };
  activity: { date: string; notes: number; conversations: number; summaries: number; quizzes: number }[];
  streak: { current: number; longest: number; activeDays: number };
};
```

to:

```tsx
type Analytics = {
  totals: {
    notes: number;
    conversations: number;
    messages: number;
    summaries: number;
    quizzes: number;
    questions: number;
    chunks: number;
    storageBytes: number;
  };
  activity: { date: string; notes: number; conversations: number; summaries: number; quizzes: number }[];
  streak: { current: number; longest: number; activeDays: number };
  quizPerformance: { attemptsCount: number; averageScorePct: number; bestScorePct: number };
};
```

Then add a new card after the "Last 14 days" `GlowCard` and before the "Study coach" `GlowCard`. Change:

```tsx
      <GlowCard className="group p-4">
        <span
          aria-hidden="true"
          className="absolute inset-x-0 top-0 h-0.5 bg-accent-gradient opacity-0 transition-opacity duration-200 group-hover:opacity-100"
        />
        <h2 className="mb-2 text-sm font-medium text-muted-foreground">Last 14 days</h2>
        <ActivityChart data={data.activity} />
        {/* Beam colors come from --color-accent-from/-to (theme tokens). */}
        <BorderBeam />
      </GlowCard>

      {/* Clicks anywhere in this card -- including "Get insights" -- ripple
          outward through the GlowCard like a disturbance in still water. */}
      <GlowCard className="group flex flex-col gap-2 p-4">
```

to:

```tsx
      <GlowCard className="group p-4">
        <span
          aria-hidden="true"
          className="absolute inset-x-0 top-0 h-0.5 bg-accent-gradient opacity-0 transition-opacity duration-200 group-hover:opacity-100"
        />
        <h2 className="mb-2 text-sm font-medium text-muted-foreground">Last 14 days</h2>
        <ActivityChart data={data.activity} />
        {/* Beam colors come from --color-accent-from/-to (theme tokens). */}
        <BorderBeam />
      </GlowCard>

      <GlowCard className="group p-4">
        <span
          aria-hidden="true"
          className="absolute inset-x-0 top-0 h-0.5 bg-accent-gradient opacity-0 transition-opacity duration-200 group-hover:opacity-100"
        />
        <h2 className="mb-2 text-sm font-medium text-muted-foreground">Quiz performance</h2>
        {data.quizPerformance.attemptsCount === 0 ? (
          <p className="text-sm text-muted-foreground">Take a quiz to see your performance here.</p>
        ) : (
          <div className="grid grid-cols-3 gap-3">
            <div>
              <p className="text-xs text-muted-foreground">Average score</p>
              <p className="text-xl font-semibold">{data.quizPerformance.averageScorePct}%</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Best score</p>
              <p className="text-xl font-semibold">{data.quizPerformance.bestScorePct}%</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Attempts</p>
              <p className="text-xl font-semibold">{data.quizPerformance.attemptsCount}</p>
            </div>
          </div>
        )}
        <BorderBeam />
      </GlowCard>

      {/* Clicks anywhere in this card -- including "Get insights" -- ripple
          outward through the GlowCard like a disturbance in still water. */}
      <GlowCard className="group flex flex-col gap-2 p-4">
```

- [ ] **Step 6: Manually verify in the browser**

Run: `npm run dev` (if not already running). Go to `/analytics` on an account with quiz attempts (e.g. `ibbi`, which has a recorded attempt from the earlier audit) and confirm the "Quiz performance" card shows real average/best/attempts numbers. Check a fresh account and confirm it shows the "Take a quiz..." empty state instead.

- [ ] **Step 7: Commit**

```bash
git add src/app/api/analytics/route.ts src/app/api/analytics/route.test.ts "src/app/(dashboard)/analytics/page.tsx"
git commit -m "feat: surface quiz performance (avg/best score) on the Analytics page"
```

---

### Task 9: Full verification pass

**Files:** None — verification only.

- [ ] **Step 1: Run the full test suite**

Run: `npx vitest run`
Expected: All tests pass, including every test added in Tasks 2–8.

- [ ] **Step 2: Manual end-to-end pass in the browser**

With `npm run dev` and `npm run dev:inngest` both running, sign in and check, in order:
1. `/dashboard` — header is flat (not frosted), Continue card links to the right place, streak tiles show real numbers, nav grid unchanged.
2. `/chat` — model dropdown present, defaults correctly, switching it changes the request payload, "New chat" resets it.
3. `/analytics` — new "Quiz performance" card shows real numbers (or the empty state on a fresh account).
4. `/summaries` — a long summary shows "Show more", expands/collapses correctly; a short one shows no toggle.

- [ ] **Step 3: Final commit (if any manual fixes were needed)**

```bash
git add -A
git commit -m "fix: address issues found in inner-app elevation verification pass"
```

(Skip this commit if Steps 1–2 found nothing to fix.)
