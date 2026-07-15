# Studify Summaries (Phase 4 of 7) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a signed-in user generate an exam-ready Markdown summary of any of their notes (map-reduce for long documents), view it, regenerate it, delete it, and download it as PDF or CSV.

**Architecture:** Summarization reuses `Note.extractedText` (already populated by Phase 2's extraction pipeline) — no new file processing. A new non-streaming `chatComplete` is added to Phase 3's `ai-providers.ts` (its brief explicitly anticipated this). Short documents are summarized in one pass; long documents are split into segments, each summarized individually (fast model), then combined into one final summary (higher-quality model) — the same map-reduce shape as the old app. One `Summary` document exists per `(userId, noteId)` pair — regenerating upserts it, never duplicates. PDF/CSV export happens entirely client-side (jsPDF + a CSV blob), matching the old app — no server route needed for export.

**Tech Stack:** Reuses Phase 3's `ai-providers.ts` (adding `chatComplete`), Phase 1's `connectDB()`/models, Phase 2/3's rate-limit factory. New: `jspdf` for client-side PDF generation.

## Global Constraints

- **No Mongoose schema field may be named `model`** — Phase 3 discovered this collides with Mongoose's inherited `Document.prototype.model()` method (a real API), forcing an unsafe type cast that had to be fixed after the fact. The `Summary` model's "which AI model generated this" field is named `aiModel` from the start.
- Map-reduce constants match the old app exactly: `SINGLE_PASS_CHARS = 18000`, `SEG_SIZE = 14000`, `MAX_SEGMENTS = 6` (so `MAX_TOTAL = 84000`).
- Every route validates input with Zod (reusing `conversationIdParamSchema`'s 24-hex-char shape pattern — either a shared `objectIdParamSchema` or a note/summary-specific equivalent; check what already exists in `src/lib/validators/` before adding a third copy of the same regex) and enforces `userId` ownership on every read/write.
- Summary generation is rate-limited per user (`summariesRatelimit`, built from Phase 3's `createLazyRatelimit` factory) — it calls the same shared Groq/Cerebras budget as chat.
- Only notes with `status: "ready"` and non-empty `extractedText` can be summarized — a `"processing"` or `"failed"` note, or one with no extractable text, returns a clear 4xx, not a confusing AI error.
- File structure: `src/lib/summaries/text.ts` (cleaning/segmentation), `src/lib/summaries/generate.ts` (map-reduce orchestration), `src/lib/summaries/pdf.ts` + `src/lib/summaries/csv.ts` (client-side export), `src/app/api/summaries/**`, `src/app/(dashboard)/summaries/**` — consistent with prior phases' conventions.

---

### Task 1: `chatComplete`, Summary model extension, summaries rate limiter, install jsPDF

**Files:**
- Modify: `src/lib/ai-providers.ts`
- Modify: `src/lib/ai-providers.test.ts`
- Modify: `src/models/summary.model.ts`
- Modify: `src/models/summary.model.test.ts` (create if it doesn't exist yet — check first)
- Modify: `src/lib/rate-limit.ts`
- Modify: `src/lib/rate-limit.test.ts`
- Modify: `package.json`

**Interfaces:**
- Consumes: Phase 3's `ai-providers.ts` internals (`resolveModel`, `activeProviders`, `providerModelId`, `authHeaders`, `friendlyError`, `isRetryable`, `retryDelayMs`, `MAX_RETRIES`, `toMessages`).
- Produces: `chatComplete(modelId, messages, options?): Promise<string>` and `Summary.aiModel`/`Summary.truncated` fields and `summariesRatelimit`, all consumed by Task 3/4.

- [ ] **Step 1: Install jsPDF**

```bash
npm install jspdf
```

- [ ] **Step 2: Write the failing test for `chatComplete`**

Add to `src/lib/ai-providers.test.ts`:

```typescript
describe("chatComplete", () => {
  beforeEach(() => {
    process.env.GROQ_API_KEY = "test-key";
    vi.resetModules();
  });

  afterEach(() => {
    delete process.env.GROQ_API_KEY;
    global.fetch = originalFetch;
  });

  it("returns the full text from a non-streaming completion", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ choices: [{ message: { content: "The answer is 42." } }] }),
    }) as never;

    const { chatComplete } = await import("./ai-providers");
    const result = await chatComplete("llama-3.1-8b-instant", [{ role: "user", content: "hi" }]);
    expect(result).toBe("The answer is 42.");
  });

  it("throws when the model returns an empty response", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ choices: [{ message: { content: "" } }] }),
    }) as never;

    const { chatComplete } = await import("./ai-providers");
    await expect(
      chatComplete("llama-3.1-8b-instant", [{ role: "user", content: "hi" }])
    ).rejects.toThrow(/empty response/i);
  });

  it("falls back to Cerebras on a Groq quota error", async () => {
    process.env.CEREBRAS_API_KEY = "test-cerebras-key";
    vi.resetModules();
    const fetchMock = vi.fn();
    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 429,
      headers: { get: () => null },
      json: async () => ({ error: { message: "rate limited" } }),
    });
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ choices: [{ message: { content: "Fallback answer." } }] }),
    });
    global.fetch = fetchMock as never;

    const { chatComplete } = await import("./ai-providers");
    const result = await chatComplete("llama-3.1-8b-instant", [{ role: "user", content: "hi" }]);
    expect(result).toBe("Fallback answer.");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    delete process.env.CEREBRAS_API_KEY;
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npm test`
Expected: FAIL — `chatComplete` is not exported.

- [ ] **Step 4: Implement `chatComplete`**

Add to `src/lib/ai-providers.ts` (reuses the existing private helpers already defined in the file — `resolveModel`, `activeProviders`, `providerModelId`, `authHeaders`, `friendlyError`, `isRetryable`, `retryDelayMs`, `MAX_RETRIES`, `toMessages`, `sleep`, `isQuotaError`):

```typescript
export type ChatCompleteOptions = {
  system?: string;
  temperature?: number;
  maxTokens?: number;
};

async function completeOnce(
  provider: { name: string; url: string },
  modelId: string,
  messages: ChatMessage[],
  options: ChatCompleteOptions,
  retry: boolean
): Promise<string> {
  const body: Record<string, unknown> = {
    model: providerModelId(provider.name, modelId),
    messages: toMessages(messages, options.system),
  };
  if (options.temperature != null) body.temperature = options.temperature;
  if (options.maxTokens != null) body.max_tokens = options.maxTokens;

  const maxRetries = retry ? MAX_RETRIES : 0;
  let res: Response;
  for (let attempt = 0; ; attempt++) {
    res = await fetch(provider.url, { method: "POST", headers: authHeaders(provider.name), body: JSON.stringify(body) });
    if (isRetryable(res.status) && attempt < maxRetries) {
      await sleep(retryDelayMs(res, attempt));
      continue;
    }
    break;
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(friendlyError(res.status, data)) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  const text = data?.choices?.[0]?.message?.content || "";
  if (!text) throw new Error("The model returned an empty response. Try again.");
  return text;
}

export async function chatComplete(
  modelId: string,
  messages: ChatMessage[],
  options: ChatCompleteOptions = {}
): Promise<string> {
  resolveModel(modelId);
  const providers = activeProviders();
  if (!providers.length) throw new Error("AI isn't configured — add GROQ_API_KEY (or CEREBRAS_API_KEY) on the server.");

  let lastErr: Error | undefined;
  for (let i = 0; i < providers.length; i++) {
    const isLast = i === providers.length - 1;
    try {
      return await completeOnce(providers[i], modelId, messages, options, isLast);
    } catch (err) {
      lastErr = err as Error;
      if (!isQuotaError(err as { status?: number; message?: string }) || isLast) throw err;
    }
  }
  throw lastErr;
}
```

If any of the reused private helpers (`resolveModel`, `activeProviders`, etc.) aren't accessible because they're not exported and you're adding this in a way that can't reach them, read the current file structure first — they should already be in the same module scope since you're adding to the same file, not a new one.

- [ ] **Step 5: Run test to verify it passes**

Run: `npm test`
Expected: PASS.

- [ ] **Step 6: Write the failing test for the Summary model extension**

Create `src/models/summary.model.test.ts` if it doesn't exist (check first):

```typescript
import { describe, it, expect } from "vitest";
import { Summary } from "./summary.model";

describe("Summary model", () => {
  it("requires userId, noteId, and content", () => {
    const summary = new Summary({});
    const err = summary.validateSync();
    expect(err?.errors.userId).toBeDefined();
    expect(err?.errors.noteId).toBeDefined();
    expect(err?.errors.content).toBeDefined();
  });

  it("accepts aiModel and defaults truncated to false", () => {
    const summary = new Summary({
      userId: "user_123",
      noteId: "507f1f77bcf86cd799439011",
      content: "## Overview\n...",
      aiModel: "llama-3.3-70b-versatile",
    });
    const err = summary.validateSync();
    expect(err).toBeUndefined();
    expect(summary.truncated).toBe(false);
  });
});
```

- [ ] **Step 7: Run test to verify it fails**

Run: `npm test`
Expected: FAIL (or the file doesn't exist yet, depending on whether Phase 1 added one — check first; if it already exists with different tests, ADD these two, don't replace existing ones).

- [ ] **Step 8: Extend the Summary model**

In `src/models/summary.model.ts`, add to the schema definition:

```typescript
    aiModel: { type: String }, // which AI model produced this (never name a schema field "model" — collides with Mongoose's Document.model() method)
    truncated: { type: Boolean, default: false }, // was the source text too long to summarize in full
```

- [ ] **Step 9: Run test to verify it passes**

Run: `npm test`
Expected: PASS.

- [ ] **Step 10: Write the failing test for `summariesRatelimit`**

Add to `src/lib/rate-limit.test.ts`, mirroring the existing `chatRatelimit` test block, asserting `summariesRatelimit` is built from the same `createLazyRatelimit` factory with its own distinct prefix.

- [ ] **Step 11: Run test to verify it fails**

Run: `npm test`
Expected: FAIL — `summariesRatelimit` is not exported.

- [ ] **Step 12: Add `summariesRatelimit`**

In `src/lib/rate-limit.ts`, add alongside `notesRatelimit`/`chatRatelimit`:

```typescript
// 15 summary generations per 15 minutes per user — map-reduce summarization can
// make several AI calls per request (one per segment, plus the combine pass),
// so this budget is intentionally tighter than chat's per-message limit.
export const summariesRatelimit = createLazyRatelimit("ratelimit:summaries", 15, "15 m");
```

- [ ] **Step 13: Run test to verify it passes**

Run: `npm test`
Expected: PASS.

- [ ] **Step 14: Run the full suite and build**

Run: `npm test && npm run build`
Expected: all tests pass, build succeeds.

- [ ] **Step 15: Commit**

```bash
git add package.json package-lock.json src/lib/ai-providers.ts src/lib/ai-providers.test.ts \
  src/models/summary.model.ts src/models/summary.model.test.ts src/lib/rate-limit.ts src/lib/rate-limit.test.ts
git commit -m "feat: add non-streaming chatComplete, extend Summary model, add summaries rate limiter"
```

---

### Task 2: Text cleaning and segmentation utilities

**Files:**
- Create: `src/lib/summaries/text.ts`
- Test: `src/lib/summaries/text.test.ts`

**Interfaces:**
- Consumes: nothing new.
- Produces: `cleanText(raw: string): string` and `splitSegments(text: string, size: number): string[]`, used by Task 3.

- [ ] **Step 1: Write the failing tests**

```typescript
// src/lib/summaries/text.test.ts
import { describe, it, expect } from "vitest";
import { cleanText, splitSegments } from "./text";

describe("cleanText", () => {
  it("joins hyphenated line breaks", () => {
    expect(cleanText("This is an exam-\nple sentence.")).toBe("This is an example sentence.");
  });

  it("collapses runs of whitespace and blank lines", () => {
    expect(cleanText("Line one.\n\n\n\nLine two.   with   spaces")).toBe(
      "Line one.\n\nLine two. with spaces"
    );
  });

  it("trims leading/trailing whitespace", () => {
    expect(cleanText("  \n hello \n  ")).toBe("hello");
  });
});

describe("splitSegments", () => {
  it("returns the whole text as one segment when shorter than size", () => {
    expect(splitSegments("short text", 1000)).toEqual(["short text"]);
  });

  it("splits long text into multiple segments preferring paragraph/sentence breaks", () => {
    const para = "This is a sentence. ".repeat(100); // ~2000 chars
    const result = splitSegments(para, 500);
    expect(result.length).toBeGreaterThan(1);
    for (const seg of result) expect(seg.length).toBeGreaterThan(0);
  });

  it("caps the number of segments at MAX_SEGMENTS (6)", () => {
    const huge = "word ".repeat(100000);
    const result = splitSegments(huge, 100);
    expect(result.length).toBeLessThanOrEqual(6);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test`
Expected: FAIL — `./text` does not exist.

- [ ] **Step 3: Implement**

```typescript
// src/lib/summaries/text.ts
const MAX_SEGMENTS = 6;

// pdf-parse (and slide/doc extraction) leave messy whitespace and hyphenated line
// breaks. Clean it up so the model reads coherent prose.
export function cleanText(raw: string): string {
  return String(raw)
    .replace(/\r/g, "")
    .replace(/-\n(\p{L})/gu, "$1") // join hyphenated line breaks: "exam-\nple" → "example"
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// Split long text into a few segments, preferring paragraph/sentence boundaries.
export function splitSegments(text: string, size: number): string[] {
  const segments: string[] = [];
  let start = 0;
  while (start < text.length && segments.length < MAX_SEGMENTS) {
    let end = Math.min(start + size, text.length);
    if (end < text.length) {
      const slice = text.slice(start, end);
      const brk = Math.max(slice.lastIndexOf("\n\n"), slice.lastIndexOf(". "));
      if (brk > size * 0.5) end = start + brk + 1;
    }
    const seg = text.slice(start, end).trim();
    if (seg) segments.push(seg);
    start = end;
  }
  return segments;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/summaries/text.ts src/lib/summaries/text.test.ts
git commit -m "feat: add text cleaning and segmentation utilities for summarization"
```

---

### Task 3: Map-reduce summary generation

**Files:**
- Create: `src/lib/summaries/generate.ts`
- Test: `src/lib/summaries/generate.test.ts`

**Interfaces:**
- Consumes: `chatComplete` (Task 1), `splitSegments` (Task 2).
- Produces: `generateSummary(fullText: string): Promise<string>`, used by Task 4's route.

- [ ] **Step 1: Write the failing tests**

```typescript
// src/lib/summaries/generate.test.ts
import { describe, it, expect, vi, beforeEach } from "vitest";

const chatCompleteMock = vi.fn();
vi.mock("@/lib/ai-providers", () => ({ chatComplete: (...args: unknown[]) => chatCompleteMock(...args) }));

describe("generateSummary", () => {
  beforeEach(() => vi.clearAllMocks());

  it("summarizes short text in a single pass using the reduce model", async () => {
    chatCompleteMock.mockResolvedValue("## Overview\nA short summary.");
    const { generateSummary } = await import("./generate");

    const result = await generateSummary("Some short note text.");
    expect(result).toBe("## Overview\nA short summary.");
    expect(chatCompleteMock).toHaveBeenCalledTimes(1);
    expect(chatCompleteMock.mock.calls[0][0]).toBe("llama-3.3-70b-versatile");
  });

  it("map-reduces long text: summarizes each segment with the fast model, then combines with the reduce model", async () => {
    chatCompleteMock
      .mockResolvedValueOnce("Part 1 notes")
      .mockResolvedValueOnce("Part 2 notes")
      .mockResolvedValueOnce("## Overview\nCombined summary.");

    const { generateSummary } = await import("./generate");
    const longText = "Sentence. ".repeat(3000); // well over the 18000-char single-pass threshold

    const result = await generateSummary(longText);
    expect(result).toBe("## Overview\nCombined summary.");
    expect(chatCompleteMock).toHaveBeenCalledTimes(3);
    // First two calls use the fast map model, last call uses the reduce model.
    expect(chatCompleteMock.mock.calls[0][0]).toBe("llama-3.1-8b-instant");
    expect(chatCompleteMock.mock.calls[1][0]).toBe("llama-3.1-8b-instant");
    expect(chatCompleteMock.mock.calls[2][0]).toBe("llama-3.3-70b-versatile");
  });

  it("keeps partial results if a later segment fails, and still produces a combined summary", async () => {
    chatCompleteMock
      .mockResolvedValueOnce("Part 1 notes")
      .mockRejectedValueOnce(new Error("rate limited"))
      .mockResolvedValueOnce("## Overview\nSummary from partial notes.");

    const { generateSummary } = await import("./generate");
    const longText = "Sentence. ".repeat(3000);

    const result = await generateSummary(longText);
    expect(result).toBe("## Overview\nSummary from partial notes.");
  });

  it("rethrows if the very first segment fails (no partial results to fall back on)", async () => {
    chatCompleteMock.mockRejectedValue(new Error("AI unavailable"));
    const { generateSummary } = await import("./generate");
    const longText = "Sentence. ".repeat(3000);

    await expect(generateSummary(longText)).rejects.toThrow("AI unavailable");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test`
Expected: FAIL — `./generate` does not exist.

- [ ] **Step 3: Implement**

```typescript
// src/lib/summaries/generate.ts
import { chatComplete } from "@/lib/ai-providers";
import { splitSegments } from "./text";

const REDUCE_MODEL = "llama-3.3-70b-versatile"; // final, higher-quality pass
const MAP_MODEL = "llama-3.1-8b-instant"; // fast pass over each part
const SINGLE_PASS_CHARS = 18000; // short docs are summarized in one shot
const SEG_SIZE = 14000; // per-part size when a doc is long

const SUMMARY_SYSTEM =
  "You are an expert study assistant that writes clear, thorough, exam-ready summaries of a " +
  "student's material. Your summary must be detailed enough that a student could revise from it " +
  "WITHOUT re-reading the original. Summarize ONLY what is in the provided text — never invent " +
  "facts, numbers, or definitions. Preserve the concrete details that matter for studying: " +
  "definitions, key numbers, formulas, names, dates, examples, and cause-and-effect relationships. " +
  "Write full, informative sentences — never vague one-word fragments or generic filler. Use clear Markdown.";

function finalPrompt(text: string): string {
  return (
    "Write a study summary of the following material for a student revising for an exam. Be specific " +
    "and substantive — every line should teach something concrete. Avoid vague, generic statements. " +
    "Respond in Markdown using exactly these section headings:\n\n" +
    "## Overview\n3-4 sentences explaining what the material covers and why it matters.\n\n" +
    "## Key Points\nA detailed bullet list of the most important ideas. Each bullet must be a complete, " +
    "informative sentence that actually explains the idea — include the specific facts, numbers, examples, " +
    "and reasoning from the text, not just keywords. Cover all the major topics; group related points together.\n\n" +
    "## Key Terms\nA bullet list of **term** — a clear, self-contained definition. Include every important " +
    "term, concept, or formula in the material (omit this section only if there genuinely are none).\n\n" +
    "Be comprehensive but do not repeat yourself. Material:\n---\n" + text
  );
}

function segmentPrompt(text: string, i: number, n: number): string {
  return (
    `This is part ${i} of ${n} of a longer document. Extract ALL the important information from THIS part ` +
    "as a detailed bullet list — key ideas, facts, definitions, numbers, formulas, names, and examples. " +
    "Keep the specifics; do not generalize or drop details. Use only what's in the text.\n\n" +
    "---\n" + text
  );
}

function combinePrompt(noteBlocks: string): string {
  return (
    "Below are detailed notes taken from consecutive parts of one document. Merge them into a single, " +
    "de-duplicated, exam-ready study summary in Markdown using exactly these headings:\n\n" +
    "## Overview\n3-4 sentences explaining what the material covers and why it matters.\n\n" +
    "## Key Points\nA detailed bullet list. Each bullet must be a complete, informative sentence that " +
    "explains the idea with its specific facts, numbers, and examples — not just keywords. Cover all major " +
    "topics and group related points together.\n\n" +
    "## Key Terms\nA bullet list of **term** — a clear definition (omit only if there genuinely are none).\n\n" +
    "Preserve the specific details from the notes; do not water them down. Notes:\n---\n" + noteBlocks
  );
}

// Summarize the whole document. Short docs → one pass. Long docs → map-reduce:
// summarize each part, then combine the parts into one clean summary.
export async function generateSummary(fullText: string): Promise<string> {
  if (fullText.length <= SINGLE_PASS_CHARS) {
    return chatComplete(REDUCE_MODEL, [{ role: "user", content: finalPrompt(fullText) }], {
      system: SUMMARY_SYSTEM,
    });
  }

  const segments = splitSegments(fullText, SEG_SIZE);
  const partials: string[] = [];
  for (let i = 0; i < segments.length; i++) {
    try {
      const part = await chatComplete(
        MAP_MODEL,
        [{ role: "user", content: segmentPrompt(segments[i], i + 1, segments.length) }],
        { system: SUMMARY_SYSTEM, maxTokens: 1300 }
      );
      partials.push(`### Part ${i + 1}\n${part}`);
    } catch (err) {
      if (partials.length) break; // keep what we have if a later part fails (e.g. rate limit)
      throw err;
    }
  }

  return chatComplete(REDUCE_MODEL, [{ role: "user", content: combinePrompt(partials.join("\n\n")) }], {
    system: SUMMARY_SYSTEM,
  });
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test`
Expected: PASS — all 4 tests pass.

- [ ] **Step 5: Run the full suite and build**

Run: `npm test && npm run build`
Expected: all tests pass, build succeeds.

- [ ] **Step 6: Commit**

```bash
git add src/lib/summaries/generate.ts src/lib/summaries/generate.test.ts
git commit -m "feat: add map-reduce summary generation"
```

---

### Task 4: POST /api/summaries/[noteId] — generate/regenerate

**Files:**
- Create: `src/lib/validators/summary.schema.ts` (or reuse an existing shared id-validator — check `src/lib/validators/chat.schema.ts` and `src/lib/validators/note.schema.ts` first; if a generic 24-hex-char schema already exists in a shared location, import it instead of adding a third copy)
- Create: `src/app/api/summaries/[noteId]/route.ts`
- Test: `src/app/api/summaries/[noteId]/route.test.ts`

**Interfaces:**
- Consumes: `auth()`, `connectDB()`, `Note`/`Summary` models, `cleanText` (Task 2), `generateSummary` (Task 3), `summariesRatelimit` (Task 1).
- Produces: `POST /api/summaries/[noteId]`, used by Task 7's UI.

- [ ] **Step 1: Check for an existing reusable id-validator before adding a new one**

Read `src/lib/validators/note.schema.ts` and `src/lib/validators/chat.schema.ts`. If both already independently define the same `/^[0-9a-fA-F]{24}$/` regex under different names (`noteIdParamSchema`, `conversationIdParamSchema`), this is your signal that Phase 2/3 already established a "one schema per resource, same shape" pattern rather than a shared generic one — follow that established precedent and add `noteIdParamSchema` reuse directly (it's already the exact right shape for validating a note id, which is what this route needs) rather than creating a third near-duplicate. Only create a new schema file if neither existing one fits.

- [ ] **Step 2: Write the failing test**

```typescript
// src/app/api/summaries/[noteId]/route.test.ts
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@clerk/nextjs/server", () => ({ auth: vi.fn() }));
vi.mock("@/lib/db", () => ({ connectDB: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/rate-limit", () => ({
  summariesRatelimit: { limit: vi.fn().mockResolvedValue({ success: true }) },
}));
vi.mock("@/lib/summaries/generate", () => ({ generateSummary: vi.fn() }));

const findByIdMock = vi.fn();
vi.mock("@/models/note.model", () => ({ Note: { findById: (...args: unknown[]) => findByIdMock(...args) } }));

const findOneAndUpdateMock = vi.fn();
vi.mock("@/models/summary.model", () => ({
  Summary: { findOneAndUpdate: (...args: unknown[]) => findOneAndUpdateMock(...args) },
}));

import { auth } from "@clerk/nextjs/server";
import { generateSummary } from "@/lib/summaries/generate";
import { POST } from "./route";

function ctx(noteId: string) {
  return { params: Promise.resolve({ noteId }) };
}

describe("POST /api/summaries/[noteId]", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(auth).mockResolvedValue({ userId: "user_123" } as never);
  });

  it("returns 401 when unauthenticated", async () => {
    vi.mocked(auth).mockResolvedValue({ userId: null } as never);
    const res = await POST(new Request("http://localhost", { method: "POST" }), ctx("507f1f77bcf86cd799439011"));
    expect(res.status).toBe(401);
  });

  it("returns 400 for a malformed note id", async () => {
    const res = await POST(new Request("http://localhost", { method: "POST" }), ctx("bad-id"));
    expect(res.status).toBe(400);
  });

  it("returns 404 when the note doesn't exist", async () => {
    findByIdMock.mockResolvedValue(null);
    const res = await POST(new Request("http://localhost", { method: "POST" }), ctx("507f1f77bcf86cd799439011"));
    expect(res.status).toBe(404);
  });

  it("returns 403 when the note belongs to another user", async () => {
    findByIdMock.mockResolvedValue({ userId: "someone_else" });
    const res = await POST(new Request("http://localhost", { method: "POST" }), ctx("507f1f77bcf86cd799439011"));
    expect(res.status).toBe(403);
  });

  it("returns 422 when the note has no extractable text", async () => {
    findByIdMock.mockResolvedValue({ userId: "user_123", status: "ready", extractedText: "   " });
    const res = await POST(new Request("http://localhost", { method: "POST" }), ctx("507f1f77bcf86cd799439011"));
    expect(res.status).toBe(422);
  });

  it("returns 400 when the note is still processing", async () => {
    findByIdMock.mockResolvedValue({ userId: "user_123", status: "processing", extractedText: "" });
    const res = await POST(new Request("http://localhost", { method: "POST" }), ctx("507f1f77bcf86cd799439011"));
    expect(res.status).toBe(400);
  });

  it("generates and upserts a summary on success", async () => {
    findByIdMock.mockResolvedValue({
      _id: "507f1f77bcf86cd799439011",
      userId: "user_123",
      title: "Lecture 1",
      status: "ready",
      extractedText: "Some real note content here.",
    });
    vi.mocked(generateSummary).mockResolvedValue("## Overview\nA summary.");
    findOneAndUpdateMock.mockResolvedValue({ content: "## Overview\nA summary." });

    const res = await POST(new Request("http://localhost", { method: "POST" }), ctx("507f1f77bcf86cd799439011"));
    expect(res.status).toBe(200);
    expect(findOneAndUpdateMock).toHaveBeenCalledWith(
      { userId: "user_123", noteId: "507f1f77bcf86cd799439011" },
      expect.objectContaining({ content: "## Overview\nA summary." }),
      expect.objectContaining({ upsert: true })
    );
  });

  it("returns 429 when rate limited", async () => {
    const { summariesRatelimit } = await import("@/lib/rate-limit");
    vi.mocked(summariesRatelimit.limit).mockResolvedValueOnce({ success: false } as never);
    const res = await POST(new Request("http://localhost", { method: "POST" }), ctx("507f1f77bcf86cd799439011"));
    expect(res.status).toBe(429);
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npm test`
Expected: FAIL — `./route` does not exist.

- [ ] **Step 4: Implement the route**

```typescript
// src/app/api/summaries/[noteId]/route.ts
import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { connectDB } from "@/lib/db";
import { Note } from "@/models/note.model";
import { Summary } from "@/models/summary.model";
import { noteIdParamSchema } from "@/lib/validators/note.schema";
import { summariesRatelimit } from "@/lib/rate-limit";
import { cleanText } from "@/lib/summaries/text";
import { generateSummary } from "@/lib/summaries/generate";

const MAX_TOTAL = 14000 * 6; // SEG_SIZE * MAX_SEGMENTS, matches generate.ts

type RouteContext = { params: Promise<{ noteId: string }> };

export async function POST(_request: Request, { params }: RouteContext) {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
  }

  const { noteId } = await params;
  const parsed = noteIdParamSchema.safeParse(noteId);
  if (!parsed.success) {
    return NextResponse.json({ message: "Invalid note id." }, { status: 400 });
  }

  const { success } = await summariesRatelimit.limit(userId);
  if (!success) {
    return NextResponse.json(
      { message: "Too many summary requests. Please wait a few minutes and try again." },
      { status: 429 }
    );
  }

  await connectDB();

  const note = await Note.findById(parsed.data);
  if (!note) {
    return NextResponse.json({ message: "Note not found." }, { status: 404 });
  }
  if (note.userId !== userId) {
    return NextResponse.json({ message: "Access denied." }, { status: 403 });
  }
  if (note.status !== "ready") {
    return NextResponse.json(
      { message: "This note is still processing. Try again in a moment." },
      { status: 400 }
    );
  }

  const text = cleanText(note.extractedText ?? "");
  if (!text.trim()) {
    return NextResponse.json(
      { message: "No readable text found — this file may be scanned images rather than text." },
      { status: 422 }
    );
  }

  const truncated = text.length > MAX_TOTAL;
  const source = truncated ? text.slice(0, MAX_TOTAL) : text;

  let content: string;
  try {
    content = await generateSummary(source);
  } catch (err) {
    return NextResponse.json({ message: (err as Error).message || "The AI request failed." }, { status: 502 });
  }

  const summary = await Summary.findOneAndUpdate(
    { userId, noteId: note._id },
    { userId, noteId: note._id, content, aiModel: "llama-3.3-70b-versatile", truncated },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );

  return NextResponse.json({ summary });
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `npm test`
Expected: PASS — all 8 test cases pass.

- [ ] **Step 6: Run the full suite and build**

Run: `npm test && npm run build`
Expected: all tests pass, build succeeds.

- [ ] **Step 7: Commit**

```bash
git add src/app/api/summaries/\[noteId\]
git commit -m "feat: add POST /api/summaries/[noteId] generate/regenerate route"
```

---

### Task 5: GET /api/summaries (list) and DELETE /api/summaries/[id]

**Files:**
- Create: `src/app/api/summaries/route.ts`
- Create: `src/app/api/summaries/[id]/route.ts`
- Test: `src/app/api/summaries/route.test.ts`
- Test: `src/app/api/summaries/[id]/route.test.ts`

**Interfaces:**
- Consumes: `auth()`, `connectDB()`, `Summary` model, id-validation schema (Task 4).
- Produces: `GET /api/summaries` and `DELETE /api/summaries/[id]`, used by Task 7's UI.

- [ ] **Step 1: Write the failing test for GET /api/summaries**

```typescript
// src/app/api/summaries/route.test.ts
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@clerk/nextjs/server", () => ({ auth: vi.fn() }));
vi.mock("@/lib/db", () => ({ connectDB: vi.fn().mockResolvedValue(undefined) }));

const findMock = vi.fn();
vi.mock("@/models/summary.model", () => ({ Summary: { find: (...args: unknown[]) => findMock(...args) } }));

import { auth } from "@clerk/nextjs/server";
import { GET } from "./route";

describe("GET /api/summaries", () => {
  it("returns 401 when unauthenticated", async () => {
    vi.mocked(auth).mockResolvedValue({ userId: null } as never);
    const res = await GET();
    expect(res.status).toBe(401);
  });

  it("returns the caller's summaries, newest first", async () => {
    vi.mocked(auth).mockResolvedValue({ userId: "user_123" } as never);
    const sortMock = vi.fn().mockResolvedValue([{ _id: "1", content: "..." }]);
    findMock.mockReturnValue({ sort: sortMock });

    const res = await GET();
    expect(res.status).toBe(200);
    expect(findMock).toHaveBeenCalledWith({ userId: "user_123" });
    expect(sortMock).toHaveBeenCalledWith({ updatedAt: -1 });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test`
Expected: FAIL — `./route` does not exist.

- [ ] **Step 3: Implement GET /api/summaries**

```typescript
// src/app/api/summaries/route.ts
import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { connectDB } from "@/lib/db";
import { Summary } from "@/models/summary.model";

export async function GET() {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
  }

  await connectDB();
  const summaries = await Summary.find({ userId }).sort({ updatedAt: -1 });
  return NextResponse.json({ summaries });
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test`
Expected: PASS.

- [ ] **Step 5: Write the failing test for DELETE /api/summaries/[id]**

```typescript
// src/app/api/summaries/[id]/route.test.ts
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@clerk/nextjs/server", () => ({ auth: vi.fn() }));
vi.mock("@/lib/db", () => ({ connectDB: vi.fn().mockResolvedValue(undefined) }));

const findByIdMock = vi.fn();
vi.mock("@/models/summary.model", () => ({ Summary: { findById: (...args: unknown[]) => findByIdMock(...args) } }));

import { auth } from "@clerk/nextjs/server";
import { DELETE } from "./route";

function ctx(id: string) {
  return { params: Promise.resolve({ id }) };
}

describe("DELETE /api/summaries/[id]", () => {
  beforeEach(() => {
    vi.mocked(auth).mockResolvedValue({ userId: "user_123" } as never);
  });

  it("returns 400 for a malformed id", async () => {
    const res = await DELETE(new Request("http://localhost", { method: "DELETE" }), ctx("bad"));
    expect(res.status).toBe(400);
  });

  it("returns 404 when the summary doesn't exist", async () => {
    findByIdMock.mockResolvedValue(null);
    const res = await DELETE(
      new Request("http://localhost", { method: "DELETE" }),
      ctx("507f1f77bcf86cd799439011")
    );
    expect(res.status).toBe(404);
  });

  it("returns 403 when owned by another user", async () => {
    findByIdMock.mockResolvedValue({ userId: "someone_else" });
    const res = await DELETE(
      new Request("http://localhost", { method: "DELETE" }),
      ctx("507f1f77bcf86cd799439011")
    );
    expect(res.status).toBe(403);
  });

  it("deletes the summary when owned by the caller", async () => {
    const deleteOneMock = vi.fn().mockResolvedValue(undefined);
    findByIdMock.mockResolvedValue({ userId: "user_123", deleteOne: deleteOneMock });
    const res = await DELETE(
      new Request("http://localhost", { method: "DELETE" }),
      ctx("507f1f77bcf86cd799439011")
    );
    expect(res.status).toBe(200);
    expect(deleteOneMock).toHaveBeenCalled();
  });
});
```

- [ ] **Step 6: Run test to verify it fails**

Run: `npm test`
Expected: FAIL — `./route` does not exist.

- [ ] **Step 7: Implement DELETE /api/summaries/[id]**

```typescript
// src/app/api/summaries/[id]/route.ts
import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { connectDB } from "@/lib/db";
import { Summary } from "@/models/summary.model";
import { noteIdParamSchema } from "@/lib/validators/note.schema";

type RouteContext = { params: Promise<{ id: string }> };

export async function DELETE(_request: Request, { params }: RouteContext) {
  const { userId } = await auth();
  if (!userId) {
    return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  const parsed = noteIdParamSchema.safeParse(id);
  if (!parsed.success) {
    return NextResponse.json({ message: "Invalid summary id." }, { status: 400 });
  }

  await connectDB();

  const summary = await Summary.findById(parsed.data);
  if (!summary) {
    return NextResponse.json({ message: "Summary not found." }, { status: 404 });
  }
  if (summary.userId !== userId) {
    return NextResponse.json({ message: "Access denied." }, { status: 403 });
  }

  await summary.deleteOne();
  return NextResponse.json({ message: "Summary deleted." });
}
```

- [ ] **Step 8: Run test to verify it passes**

Run: `npm test`
Expected: PASS — all tests pass.

- [ ] **Step 9: Run the full suite and build**

Run: `npm test && npm run build`
Expected: all tests pass, build succeeds.

- [ ] **Step 10: Commit**

```bash
git add src/app/api/summaries/route.ts src/app/api/summaries/route.test.ts \
  src/app/api/summaries/\[id\]
git commit -m "feat: add summaries list and delete routes"
```

---

### Task 6: PDF/CSV export (client-side)

**Files:**
- Create: `src/lib/summaries/markdown-sections.ts`
- Create: `src/lib/summaries/pdf.ts`
- Create: `src/lib/summaries/csv.ts`
- Test: `src/lib/summaries/markdown-sections.test.ts`
- Test: `src/lib/summaries/csv.test.ts`

**Interfaces:**
- Consumes: `jspdf` (Task 1).
- Produces: `parseSections(markdown: string): { heading: string; lines: string[] }[]`, `downloadSummaryPdf(summary)`, `downloadSummaryCsv(summary)` — used by Task 7's UI.

- [ ] **Step 1: Write the failing test for section parsing (the only pure-logic piece worth unit testing here — `downloadSummaryPdf`/`downloadSummaryCsv` are thin browser-API glue over jsPDF/Blob and aren't practically unit-tested; `parseSections` is what both of them share and is where real bugs would hide)**

```typescript
// src/lib/summaries/markdown-sections.test.ts
import { describe, it, expect } from "vitest";
import { parseSections, stripInline } from "./markdown-sections";

describe("stripInline", () => {
  it("strips bold, italic, code, and link markdown down to plain text", () => {
    expect(stripInline("**bold** and *italic* and `code` and [a link](http://x.com)")).toBe(
      "bold and italic and code and a link"
    );
  });
});

describe("parseSections", () => {
  it("splits markdown into heading/lines sections", () => {
    const md = "## Overview\nFirst line.\nSecond line.\n\n## Key Points\n- Point one\n- Point two";
    const sections = parseSections(md);
    expect(sections).toEqual([
      { heading: "Overview", lines: ["First line.", "Second line."] },
      { heading: "Key Points", lines: ["• Point one", "• Point two"] },
    ]);
  });

  it("collects content before the first heading under 'Summary'", () => {
    const sections = parseSections("Just some text with no heading.");
    expect(sections[0].heading).toBe("Summary");
    expect(sections[0].lines).toEqual(["Just some text with no heading."]);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test`
Expected: FAIL — `./markdown-sections` does not exist.

- [ ] **Step 3: Implement section parsing**

```typescript
// src/lib/summaries/markdown-sections.ts

// Strip inline Markdown (bold/italic/code/links) down to plain readable text.
export function stripInline(text: string): string {
  return text
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "") // images
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1") // links → label
    .replace(/(\*\*|__)(.*?)\1/g, "$2") // bold
    .replace(/(\*|_)(.*?)\1/g, "$2") // italic
    .replace(/`([^`]*)`/g, "$1") // inline code
    .trim();
}

function trimBlankEnds(lines: string[]): string[] {
  let start = 0;
  let end = lines.length;
  while (start < end && !lines[start].trim()) start++;
  while (end > start && !lines[end - 1].trim()) end--;
  return lines.slice(start, end);
}

export type ParsedSection = { heading: string; lines: string[] };

// Break the Markdown summary into { heading, lines[] } sections. Any content
// before the first heading is collected under "Summary".
export function parseSections(markdown = ""): ParsedSection[] {
  const sections: ParsedSection[] = [];
  let current: ParsedSection = { heading: "Summary", lines: [] };

  for (const raw of markdown.split(/\r?\n/)) {
    const line = raw.trimEnd();
    const head = line.match(/^#{1,6}\s+(.*)$/);
    if (head) {
      if (current.lines.length) sections.push(current);
      current = { heading: stripInline(head[1]), lines: [] };
      continue;
    }
    let body = line.replace(/^\s*[-*+]\s+/, "• ");
    body = stripInline(body);
    current.lines.push(body);
  }
  if (current.lines.length) sections.push(current);

  return sections
    .map((s) => ({ heading: s.heading, lines: trimBlankEnds(s.lines) }))
    .filter((s) => s.lines.length || s.heading);
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test`
Expected: PASS.

- [ ] **Step 5: Write the failing test for CSV generation's cell-escaping (the one piece of `csv.ts` worth a pure unit test — the actual `Blob`/download trigger is browser glue)**

```typescript
// src/lib/summaries/csv.test.ts
import { describe, it, expect } from "vitest";
import { buildSummaryCsvRows } from "./csv";

describe("buildSummaryCsvRows", () => {
  it("builds metadata rows plus one row per section, escaping embedded quotes", () => {
    const rows = buildSummaryCsvRows({
      noteName: 'My "Big" Lecture',
      content: "## Overview\nAn overview line.",
      updatedAt: "2026-01-01T00:00:00.000Z",
      aiModel: "llama-3.3-70b-versatile",
    });
    expect(rows[0]).toEqual(["Section", "Content"]);
    expect(rows.some((r) => r[0] === "File" && r[1] === 'My "Big" Lecture')).toBe(true);
    expect(rows.some((r) => r[0] === "Overview" && r[1] === "An overview line.")).toBe(true);
  });
});
```

- [ ] **Step 6: Run test to verify it fails**

Run: `npm test`
Expected: FAIL — `./csv` does not exist.

- [ ] **Step 7: Implement CSV export**

```typescript
// src/lib/summaries/csv.ts
import { parseSections } from "./markdown-sections";

type SummaryLike = {
  noteName?: string;
  content: string;
  updatedAt?: string;
  createdAt?: string;
  aiModel?: string;
};

function formatDate(iso?: string): string {
  const d = iso ? new Date(iso) : new Date();
  return d.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function baseFileName(name = "summary"): string {
  return (
    name
      .replace(/\.[^.]+$/, "")
      .replace(/[^\w\d-]+/g, "_")
      .replace(/_+/g, "_")
      .replace(/^_|_$/g, "")
      .slice(0, 60) || "summary"
  );
}

export function buildSummaryCsvRows(summary: SummaryLike): string[][] {
  const rows: string[][] = [
    ["Section", "Content"],
    ["File", summary.noteName || ""],
    ["Generated", formatDate(summary.updatedAt || summary.createdAt)],
    ["Model", summary.aiModel || "—"],
  ];

  for (const section of parseSections(summary.content)) {
    const body = section.lines.join("\n").trim();
    if (body) rows.push([section.heading, body]);
  }

  return rows;
}

function csvCell(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}

export function downloadSummaryCsv(summary: SummaryLike): void {
  const rows = buildSummaryCsvRows(summary);
  const csv = rows.map((r) => r.map(csvCell).join(",")).join("\r\n");
  // BOM so Excel reads UTF-8 correctly.
  const blob = new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${baseFileName(summary.noteName)}-summary.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
```

- [ ] **Step 8: Run test to verify it passes**

Run: `npm test`
Expected: PASS.

- [ ] **Step 9: Implement PDF export (no dedicated test — thin jsPDF/browser glue; the section-parsing logic it depends on is already tested in Step 3-4)**

```typescript
// src/lib/summaries/pdf.ts
import { jsPDF } from "jspdf";
import { parseSections } from "./markdown-sections";

type SummaryLike = {
  noteName?: string;
  content: string;
  updatedAt?: string;
  createdAt?: string;
  aiModel?: string;
  truncated?: boolean;
};

function formatDate(iso?: string): string {
  const d = iso ? new Date(iso) : new Date();
  return d.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function baseFileName(name = "summary"): string {
  return (
    name
      .replace(/\.[^.]+$/, "")
      .replace(/[^\w\d-]+/g, "_")
      .replace(/_+/g, "_")
      .replace(/^_|_$/g, "")
      .slice(0, 60) || "summary"
  );
}

export function downloadSummaryPdf(summary: SummaryLike): void {
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 56;
  const maxW = pageW - margin * 2;
  let y = margin;

  const ensureSpace = (needed: number) => {
    if (y + needed > pageH - margin) {
      doc.addPage();
      y = margin;
    }
  };

  const write = (
    text: string,
    { size = 11, style = "normal", color = [40, 30, 22], gap = 4, indent = 0 }: {
      size?: number;
      style?: "normal" | "bold";
      color?: [number, number, number];
      gap?: number;
      indent?: number;
    } = {}
  ) => {
    doc.setFont("helvetica", style);
    doc.setFontSize(size);
    doc.setTextColor(color[0], color[1], color[2]);
    const lines: string[] = doc.splitTextToSize(text, maxW - indent);
    for (const ln of lines) {
      ensureSpace(size + gap);
      doc.text(ln, margin + indent, y);
      y += size + gap;
    }
  };

  write(summary.noteName || "Summary", { size: 20, style: "bold", color: [28, 18, 8], gap: 8 });
  const meta = [
    `Summary generated ${formatDate(summary.updatedAt || summary.createdAt)}`,
    summary.aiModel ? `Model: ${summary.aiModel}` : null,
    summary.truncated ? "Note: source was long; covers the first part" : null,
  ]
    .filter(Boolean)
    .join("  ·  ");
  write(meta, { size: 9, color: [140, 120, 100], gap: 10 });

  ensureSpace(16);
  doc.setDrawColor(201, 164, 122);
  doc.setLineWidth(1);
  doc.line(margin, y, pageW - margin, y);
  y += 16;

  for (const section of parseSections(summary.content)) {
    if (section.heading && section.heading !== "Summary") {
      y += 6;
      write(section.heading, { size: 13, style: "bold", color: [28, 18, 8], gap: 6 });
    }
    for (const line of section.lines) {
      if (!line.trim()) {
        y += 5;
        continue;
      }
      const bullet = line.startsWith("• ");
      write(line, { size: 11, gap: 5, indent: bullet ? 14 : 0 });
    }
    y += 4;
  }

  const pages = doc.internal.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(160, 145, 125);
    doc.text(`Studify  ·  ${p} / ${pages}`, pageW - margin, pageH - 24, { align: "right" });
  }

  doc.save(`${baseFileName(summary.noteName)}-summary.pdf`);
}
```

- [ ] **Step 10: Run the full suite and build**

Run: `npm test && npm run build`
Expected: all tests pass, build succeeds.

- [ ] **Step 11: Commit**

```bash
git add src/lib/summaries/markdown-sections.ts src/lib/summaries/markdown-sections.test.ts \
  src/lib/summaries/pdf.ts src/lib/summaries/csv.ts src/lib/summaries/csv.test.ts
git commit -m "feat: add client-side PDF/CSV summary export"
```

---

### Task 7: Summaries UI

**Files:**
- Create: `src/components/summaries/summary-card.tsx`
- Create: `src/app/(dashboard)/summaries/page.tsx`
- Test: `src/components/summaries/summary-card.test.tsx`

**Interfaces:**
- Consumes: `GET /api/summaries`, `POST /api/notes/[id]/summary` (relocated during Task 5's review to avoid a Next.js dynamic-segment routing conflict — see Task 5's fix commit), `DELETE /api/summaries/[id]` (Tasks 4-5), `downloadSummaryPdf`/`downloadSummaryCsv` (Task 6), `GET /api/notes` (Phase 2, to list notes eligible for summarization), shadcn `Button`/`Card` (Phase 1).
- Produces: the real `/summaries` page — the last piece of Phase 4.

- [ ] **Step 1: Write the failing test**

```typescript
// src/components/summaries/summary-card.test.tsx
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { SummaryCard } from "./summary-card";

const summary = {
  _id: "1",
  noteId: "note1",
  noteName: "Lecture 1",
  content: "## Overview\nAn overview.",
  updatedAt: "2026-01-01T00:00:00.000Z",
  truncated: false,
};

describe("SummaryCard", () => {
  it("renders the note name and calls onDownloadPdf/onDownloadCsv/onDelete", () => {
    const onDownloadPdf = vi.fn();
    const onDownloadCsv = vi.fn();
    const onDelete = vi.fn();

    render(
      <SummaryCard
        summary={summary}
        onDownloadPdf={onDownloadPdf}
        onDownloadCsv={onDownloadCsv}
        onDelete={onDelete}
      />
    );

    expect(screen.getByText("Lecture 1")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /pdf/i }));
    expect(onDownloadPdf).toHaveBeenCalledWith(summary);
    fireEvent.click(screen.getByRole("button", { name: /csv/i }));
    expect(onDownloadCsv).toHaveBeenCalledWith(summary);
    fireEvent.click(screen.getByRole("button", { name: /delete/i }));
    expect(onDelete).toHaveBeenCalledWith("1");
  });

  it("shows a truncated notice when the summary covers only part of a long note", () => {
    render(
      <SummaryCard
        summary={{ ...summary, truncated: true }}
        onDownloadPdf={vi.fn()}
        onDownloadCsv={vi.fn()}
        onDelete={vi.fn()}
      />
    );
    expect(screen.getByText(/covers the first part/i)).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test`
Expected: FAIL — `./summary-card` does not exist.

- [ ] **Step 3: Implement `SummaryCard`**

```typescript
// src/components/summaries/summary-card.tsx
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

type Summary = {
  _id: string;
  noteId: string;
  noteName?: string;
  content: string;
  updatedAt: string;
  truncated?: boolean;
};

export function SummaryCard({
  summary,
  onDownloadPdf,
  onDownloadCsv,
  onDelete,
}: {
  summary: Summary;
  onDownloadPdf: (summary: Summary) => void;
  onDownloadCsv: (summary: Summary) => void;
  onDelete: (id: string) => void;
}) {
  return (
    <Card className="flex flex-col gap-2 p-4">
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
      <p className="line-clamp-3 text-sm text-muted-foreground whitespace-pre-wrap">{summary.content}</p>
      <div className="flex gap-2">
        <Button size="sm" onClick={() => onDownloadPdf(summary)}>
          Download PDF
        </Button>
        <Button size="sm" variant="outline" onClick={() => onDownloadCsv(summary)}>
          Download CSV
        </Button>
      </div>
    </Card>
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test`
Expected: PASS.

- [ ] **Step 5: Implement the summaries page**

```typescript
// src/app/(dashboard)/summaries/page.tsx
"use client";

import { useCallback, useEffect, useState } from "react";
import { SummaryCard } from "@/components/summaries/summary-card";
import { Button } from "@/components/ui/button";
import { downloadSummaryPdf } from "@/lib/summaries/pdf";
import { downloadSummaryCsv } from "@/lib/summaries/csv";

type Note = { _id: string; title: string; status: "processing" | "ready" | "failed" };
type Summary = {
  _id: string;
  noteId: string;
  noteName?: string;
  content: string;
  updatedAt: string;
  truncated?: boolean;
};

export default function SummariesPage() {
  const [notes, setNotes] = useState<Note[]>([]);
  const [summaries, setSummaries] = useState<Summary[]>([]);
  const [generatingNoteId, setGeneratingNoteId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [notesRes, summariesRes] = await Promise.all([fetch("/api/notes"), fetch("/api/summaries")]);
    const notesBody = await notesRes.json();
    const summariesBody = await summariesRes.json();
    setNotes(notesBody.notes ?? []);
    setSummaries(summariesBody.summaries ?? []);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function generateSummary(noteId: string) {
    setError(null);
    setGeneratingNoteId(noteId);
    try {
      const res = await fetch(`/api/notes/${noteId}/summary`, { method: "POST" });
      const body = await res.json();
      if (!res.ok) {
        setError(body.message ?? "Could not generate summary.");
        return;
      }
      await load();
    } finally {
      setGeneratingNoteId(null);
    }
  }

  async function deleteSummary(id: string) {
    await fetch(`/api/summaries/${id}`, { method: "DELETE" });
    setSummaries((prev) => prev.filter((s) => s._id !== id));
  }

  const summarizedNoteIds = new Set(summaries.map((s) => s.noteId));
  const notesWithNames = summaries.map((s) => ({
    ...s,
    noteName: s.noteName ?? notes.find((n) => n._id === s.noteId)?.title,
  }));

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-semibold">Summaries</h1>
      {error && <p className="text-sm text-destructive">{error}</p>}

      <div className="flex flex-col gap-2">
        <h2 className="text-sm font-medium text-muted-foreground">Generate a summary</h2>
        <div className="flex flex-wrap gap-2">
          {notes
            .filter((n) => n.status === "ready" && !summarizedNoteIds.has(n._id))
            .map((note) => (
              <Button
                key={note._id}
                variant="outline"
                size="sm"
                disabled={generatingNoteId === note._id}
                onClick={() => generateSummary(note._id)}
              >
                {generatingNoteId === note._id ? "Generating…" : note.title}
              </Button>
            ))}
        </div>
      </div>

      <div className="flex flex-col gap-3">
        {notesWithNames.map((summary) => (
          <SummaryCard
            key={summary._id}
            summary={summary}
            onDownloadPdf={downloadSummaryPdf}
            onDownloadCsv={downloadSummaryCsv}
            onDelete={deleteSummary}
          />
        ))}
      </div>
    </div>
  );
}
```

- [ ] **Step 6: Manual verification**

Run: `npm run dev`. Same accepted limitation as every prior external-service-dependent task: real end-to-end verification (signing in, uploading a note, generating a summary) requires real Clerk/MongoDB/Groq credentials. Confirm what's checkable without them: the `/summaries` page compiles and renders behind the dashboard auth gate, `npm run build` succeeds.

- [ ] **Step 7: Run the full suite and build**

Run: `npm test && npm run build`
Expected: all tests pass, build succeeds.

- [ ] **Step 8: Commit**

```bash
git add src/components/summaries src/app/\(dashboard\)/summaries
git commit -m "feat: add summaries UI with generate, download, and delete"
```

---

## Definition of done for this phase

- `POST /api/notes/[id]/summary` (relocated from the originally-planned `/api/summaries/[noteId]` during Task 5's review, to avoid a Next.js sibling-dynamic-segment conflict) generates (or regenerates, upserting) a map-reduce Markdown summary of a `"ready"` note with extractable text, rate-limited per user, with clear 4xx responses for not-ready/empty-text notes and 502 on AI failure.
- `GET /api/summaries` and `DELETE /api/summaries/[id]` enforce auth + ownership with Zod-validated ids (400 on malformed input, not a 500).
- Summaries can be downloaded as PDF or CSV, entirely client-side, matching the old app's formatting.
- No Mongoose schema field is named `model` anywhere in the codebase (the Phase 3 collision lesson is applied proactively via `aiModel`).
- `/summaries` renders inside the Phase 1 dashboard shell: a list of ready-to-summarize notes, generated summaries with download/delete actions.
- `npm test` and `npm run build` both pass with zero failures.
- Every task above is committed separately.
- **Deferred, not blocking:** full browser-driven end-to-end verification (real Clerk/MongoDB/Groq credentials aren't fully set up in this environment) — same accepted limitation as every external-service-dependent task in Phases 1-3.

**Next phase:** Phase 5 (Quizzes) also reuses `chatComplete` (this phase's addition to `ai-providers.ts`) and `Note.extractedText`, plus introduces AI-generated-JSON parsing/recovery logic that will need its own dedicated test coverage per the original project audit's finding that this was the old app's most under-tested area.
