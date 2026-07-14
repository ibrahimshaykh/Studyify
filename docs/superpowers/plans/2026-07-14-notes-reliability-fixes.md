# Notes Reliability & Hardening Fixes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Address the final whole-branch review findings from the Notes phase before Phase 3 (RAG chat) builds on `Note.extractedText`/`status`: replace the unreliable `after()`-based text extraction with an Inngest-queued job (with retries), fix cascade-delete ordering so a mid-delete failure can't orphan `Chunk` documents, and apply four small hardening fixes.

**Architecture:** `POST /api/notes` now sends an `note/uploaded` event to Inngest instead of using `after()`. A separate Inngest function (`extractNoteText`, with built-in retries) picks up the event, re-fetches the file bytes from its Blob URL (it runs as an independent invocation with no access to the original request's in-memory buffer — this is a deliberate, correct constraint of queue-based background work, not a workaround), extracts text, and updates the `Note`. Inngest's retry mechanism satisfies the design spec's "retry once, then surface failed" requirement without hand-rolled retry logic.

**Tech Stack:** `inngest` (Next.js Route Handler adapter), same extraction/model code from the Notes phase.

## Global Constraints

- The Inngest function must re-fetch file bytes from `note.storageKey` (the Blob URL) — it cannot depend on any in-memory buffer from the original upload request, since Inngest functions execute as independent invocations.
- Inngest requires `INNGEST_EVENT_KEY`/`INNGEST_SIGNING_KEY` env vars in production (Inngest Cloud); locally, `npx inngest-cli@latest dev` runs a dev server with no keys needed — document both in `.env.local.example`.
- All existing Phase 2 tests must continue to pass; the `after()`-based test in `route.test.ts` gets replaced (not just deleted) with an equivalent test asserting the Inngest event is sent with the right payload.
- Cascade delete must delete dependents (`Summary`, `Quiz`, `Chunk`) BEFORE the `Note` itself, so a failure partway through leaves a recoverable `Note` rather than orphaned children with no parent.

---

### Task 1: Inngest client, extraction function, and API route

**Files:**
- Create: `src/inngest/client.ts`
- Create: `src/inngest/functions/extract-note-text.ts`
- Create: `src/app/api/inngest/route.ts`
- Test: `src/inngest/functions/extract-note-text.test.ts`

**Interfaces:**
- Consumes: `connectDB()`, `Note` model, `extractNoteText` (Task 7 of the Notes plan), `MAX_OCR_PAGES`/extraction modules — all already built.
- Produces: `inngest` client instance, an `extractNoteTextFn` Inngest function listening for `"note/uploaded"` events, and the `/api/inngest` route Inngest's own dashboard/dev-server talks to. Task 2 sends the triggering event from the upload route.

- [ ] **Step 1: Install Inngest**

```bash
npm install inngest
```

- [ ] **Step 2: Document the new env vars**

Add to `.env.local.example`:

```bash
INNGEST_EVENT_KEY=
INNGEST_SIGNING_KEY=
```

- [ ] **Step 3: Create the Inngest client**

```typescript
// src/inngest/client.ts
import { Inngest } from "inngest";

export const inngest = new Inngest({ id: "studify" });
```

- [ ] **Step 4: Write the failing test for the extraction function**

```typescript
// src/inngest/functions/extract-note-text.test.ts
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db", () => ({ connectDB: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/text-extraction", () => ({ extractNoteText: vi.fn() }));

const saveMock = vi.fn().mockResolvedValue(undefined);
const findByIdMock = vi.fn();
vi.mock("@/models/note.model", () => ({
  Note: { findById: (...args: unknown[]) => findByIdMock(...args) },
}));

const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);

describe("extractNoteTextFn handler", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    saveMock.mockResolvedValue(undefined);
  });

  it("does nothing if the note no longer exists", async () => {
    findByIdMock.mockResolvedValue(null);
    const { runExtraction } = await import("./extract-note-text");
    await runExtraction({ noteId: "507f1f77bcf86cd799439011" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("fetches the blob, extracts text, and marks the note ready", async () => {
    const { extractNoteText } = await import("@/lib/text-extraction");
    findByIdMock.mockResolvedValue({
      _id: "507f1f77bcf86cd799439011",
      fileType: "pdf",
      storageKey: "https://blob.vercel-storage.com/notes/x.pdf",
      save: saveMock,
    });
    fetchMock.mockResolvedValue({ arrayBuffer: async () => new ArrayBuffer(8) });
    vi.mocked(extractNoteText).mockResolvedValue("extracted text");

    const { runExtraction } = await import("./extract-note-text");
    const note = await runExtraction({ noteId: "507f1f77bcf86cd799439011" });

    expect(fetchMock).toHaveBeenCalledWith("https://blob.vercel-storage.com/notes/x.pdf");
    expect(note.status).toBe("ready");
    expect(note.extractedText).toBe("extracted text");
    expect(saveMock).toHaveBeenCalled();
  });

  it("marks the note failed and rethrows when extraction fails, so Inngest retries", async () => {
    const { extractNoteText } = await import("@/lib/text-extraction");
    findByIdMock.mockResolvedValue({
      _id: "507f1f77bcf86cd799439011",
      fileType: "pdf",
      storageKey: "https://blob.vercel-storage.com/notes/x.pdf",
      save: saveMock,
    });
    fetchMock.mockResolvedValue({ arrayBuffer: async () => new ArrayBuffer(8) });
    vi.mocked(extractNoteText).mockRejectedValue(new Error("ocr crashed"));

    const { runExtraction } = await import("./extract-note-text");
    await expect(runExtraction({ noteId: "507f1f77bcf86cd799439011" })).rejects.toThrow(
      "ocr crashed"
    );
    expect(saveMock).toHaveBeenCalled();
  });
});
```

- [ ] **Step 5: Run test to verify it fails**

Run: `npm test`
Expected: FAIL — `./extract-note-text` does not exist.

- [ ] **Step 6: Implement the extraction function**

The core logic is factored into a plain, directly-testable `runExtraction` function; the Inngest function wraps it with `step.run` for Inngest's own retry/observability.

```typescript
// src/inngest/functions/extract-note-text.ts
import { inngest } from "@/inngest/client";
import { connectDB } from "@/lib/db";
import { Note } from "@/models/note.model";
import { extractNoteText } from "@/lib/text-extraction";

export async function runExtraction({ noteId }: { noteId: string }) {
  await connectDB();
  const note = await Note.findById(noteId);
  if (!note) return null;

  try {
    const res = await fetch(note.storageKey);
    const buffer = Buffer.from(await res.arrayBuffer());
    const text = await extractNoteText(note.fileType, buffer);
    note.extractedText = text;
    note.status = "ready";
    await note.save();
    return note;
  } catch (err) {
    note.status = "failed";
    await note.save();
    throw err; // rethrow so Inngest's retry policy kicks in
  }
}

export const extractNoteTextFn = inngest.createFunction(
  { id: "extract-note-text", retries: 3 },
  { event: "note/uploaded" },
  async ({ event }) => {
    await runExtraction({ noteId: event.data.noteId });
  }
);
```

- [ ] **Step 7: Run test to verify it passes**

Run: `npm test`
Expected: PASS — all 3 new tests pass.

- [ ] **Step 8: Wire the Inngest API route**

```typescript
// src/app/api/inngest/route.ts
import { serve } from "inngest/next";
import { inngest } from "@/inngest/client";
import { extractNoteTextFn } from "@/inngest/functions/extract-note-text";

export const { GET, POST, PUT } = serve({
  client: inngest,
  functions: [extractNoteTextFn],
});
```

- [ ] **Step 9: Run the full suite and build**

Run: `npm test && npm run build`
Expected: all tests pass, build succeeds.

- [ ] **Step 10: Commit**

```bash
git add package.json package-lock.json .env.local.example src/inngest src/app/api/inngest
git commit -m "feat: add Inngest-queued note text extraction with built-in retries"
```

---

### Task 2: Switch the upload route to Inngest, fix cascade-delete order, and apply hardening fixes

**Files:**
- Modify: `src/app/api/notes/route.ts`
- Modify: `src/app/api/notes/route.test.ts`
- Modify: `src/app/api/notes/[id]/route.ts`
- Modify: `src/app/api/notes/[id]/route.test.ts`
- Modify: `src/lib/blob.ts`
- Modify: `src/lib/rate-limit.ts`

**Interfaces:**
- Consumes: `inngest` client (Task 1).
- Produces: the corrected `POST`/`GET`/`DELETE` routes Phase 3 will build on.

- [ ] **Step 1: Replace `after()` with an Inngest event send in the upload route**

In `src/app/api/notes/route.ts`, remove the `after(...)` block entirely (including its import) and replace it with:

```typescript
import { inngest } from "@/inngest/client";
// (remove: import { after } from "next/server"; — no longer used)
```

```typescript
  const note = await Note.create({
    userId,
    title: file.name,
    storageKey: url,
    fileType: validation.fileType,
    sizeBytes: file.size,
    status: "processing",
  });

  await inngest.send({ name: "note/uploaded", data: { noteId: note._id.toString() } });

  return NextResponse.json({ note }, { status: 201 });
```

Also remove the now-unused `extractNoteText` import from this file (extraction now lives in the Inngest function).

- [ ] **Step 2: Update the upload route's test**

In `src/app/api/notes/route.test.ts`, replace the `vi.mock("next/server", ...)` block (the `after` mock) and the `vi.mock("@/lib/text-extraction", ...)` block with:

```typescript
const sendMock = vi.fn().mockResolvedValue(undefined);
vi.mock("@/inngest/client", () => ({ inngest: { send: sendMock } }));
```

Update the 201-success test to assert the event was sent instead of asserting extraction ran:

```typescript
it("creates a processing Note, sends the extraction event, and returns 201", async () => {
  const res = await POST(makeRequest({ name: "lecture.pdf", type: "application/pdf", content: "pdf bytes" }));
  expect(res.status).toBe(201);
  const body = await res.json();
  expect(body.note.status).toBe("processing");
  expect(sendMock).toHaveBeenCalledWith({
    name: "note/uploaded",
    data: { noteId: "507f1f77bcf86cd799439011" },
  });
});
```

Remove the "does not throw when both text extraction and the failure-path save reject" test (that behavior now lives in Task 1's `extract-note-text.test.ts`, which already covers it more precisely).

- [ ] **Step 3: Run test to verify it fails, then implement, then verify it passes**

Run: `npm test` → expect FAIL (old mocks/assertions no longer match the route). Apply Step 1-2's changes. Run: `npm test` → expect PASS.

- [ ] **Step 4: Fix cascade-delete order in the DELETE route**

In `src/app/api/notes/[id]/route.ts`, reorder the success path so dependents are deleted BEFORE the note itself:

```typescript
  await deleteNoteFile(note.storageKey);
  await Summary.deleteOne({ noteId: note._id });
  await Quiz.deleteOne({ noteId: note._id });
  await Chunk.deleteMany({ noteId: note._id });
  await note.deleteOne();

  return NextResponse.json({ message: "Note deleted." });
```

(Previously `note.deleteOne()` ran first — this is the one-line reorder the review flagged: if a later step throws, the note now stays intact and retryable instead of being gone while children survive.)

- [ ] **Step 5: Update the DELETE test's ordering assertion**

In `src/app/api/notes/[id]/route.test.ts`'s cascade-delete success test, the existing assertions (`deleteNoteFile` called, `deleteOneNoteMock` called) still pass regardless of order since they don't check call ordering — no test change needed here, but add one new assertion using `vi.fn()`'s call-order data to lock in the fix:

```typescript
it("deletes dependents before the note itself", async () => {
  const callOrder: string[] = [];
  deleteOneNoteMock.mockImplementation(async () => { callOrder.push("note"); });
  deleteOneMock.mockImplementation(async () => { callOrder.push("dependent"); });
  findByIdMock.mockResolvedValue({
    _id: "507f1f77bcf86cd799439011",
    userId: "user_123",
    storageKey: "https://blob.vercel-storage.com/notes/x.pdf",
    deleteOne: deleteOneNoteMock,
  });

  await DELETE(
    new Request("http://localhost/api/notes/507f1f77bcf86cd799439011", { method: "DELETE" }),
    ctx("507f1f77bcf86cd799439011")
  );

  expect(callOrder[0]).toBe("dependent");
  expect(callOrder[callOrder.length - 1]).toBe("note");
});
```

- [ ] **Step 6: Trim the list route's payload**

In `src/app/api/notes/route.ts`'s `GET` handler, exclude `extractedText` from the list query (the single-note `GET /api/notes/[id]` still returns it in full):

```typescript
  const notes = await Note.find({ userId })
    .select("-extractedText")
    .sort({ createdAt: -1 })
    .skip((page - 1) * pageSize)
    .limit(pageSize);
```

- [ ] **Step 7: Sanitize the filename used in the Blob pathname**

In `src/lib/blob.ts`'s `uploadNoteFile`, strip any path separators from `filename` before composing the pathname:

```typescript
export async function uploadNoteFile(
  userId: string,
  filename: string,
  buffer: Buffer,
  contentType: string
): Promise<{ url: string }> {
  const safeFilename = filename.replace(/[/\\]/g, "_");
  const pathname = `notes/${userId}/${randomUUID()}-${safeFilename}`;
  const blob = await put(pathname, buffer, {
    access: "public",
    contentType,
  });
  return { url: blob.url };
}
```

- [ ] **Step 8: Derive the stored content-type from the validated file type, not the raw request**

In `src/app/api/notes/route.ts`'s `POST` handler, replace the direct pass-through of `file.type` with a lookup based on the already-validated `fileType`:

```typescript
const CONTENT_TYPE_BY_FILE_TYPE: Record<string, string> = {
  pdf: "application/pdf",
  txt: "text/plain",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  image: "application/octet-stream", // exact image subtype isn't load-bearing for this app's usage
};
```

and call `uploadNoteFile(userId, file.name, buffer, CONTENT_TYPE_BY_FILE_TYPE[validation.fileType])` instead of passing `file.type`.

- [ ] **Step 9: Clamp `pageSize` to a positive floor**

In `src/app/api/notes/route.ts`'s `GET` handler, change:

```typescript
const pageSize = Math.min(100, Number(searchParams.get("pageSize")) || DEFAULT_PAGE_SIZE);
```

to:

```typescript
const pageSize = Math.min(100, Math.max(1, Number(searchParams.get("pageSize")) || DEFAULT_PAGE_SIZE));
```

- [ ] **Step 10: Lazily construct the rate limiter**

In `src/lib/rate-limit.ts`, avoid throwing at module-evaluation time if Upstash env vars are missing (which would currently break `GET /api/notes` too, since it imports the same module graph as `POST`) — wrap construction in a lazy getter:

```typescript
// src/lib/rate-limit.ts
import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";

let instance: Ratelimit | null = null;

function getRatelimit(): Ratelimit {
  if (!instance) {
    instance = new Ratelimit({
      redis: Redis.fromEnv(),
      limiter: Ratelimit.slidingWindow(20, "15 m"),
      prefix: "ratelimit:notes",
    });
  }
  return instance;
}

export const notesRatelimit = {
  limit: (key: string) => getRatelimit().limit(key),
};
```

This keeps the same `notesRatelimit.limit(userId)` call site in `route.ts` unchanged.

- [ ] **Step 11: Update the rate-limit test for the lazy pattern**

The existing `src/lib/rate-limit.test.ts` asserted on `new Ratelimit(...)` being called and its returned `.limit`. Update it to confirm laziness — `Ratelimit`'s constructor is NOT called until `notesRatelimit.limit(...)` is invoked:

```typescript
// src/lib/rate-limit.test.ts
import { describe, it, expect, vi } from "vitest";

vi.mock("@upstash/redis", () => ({
  Redis: { fromEnv: vi.fn(() => ({})) },
}));

const limitMock = vi.fn().mockResolvedValue({ success: true });
const RatelimitConstructorMock = vi.fn(function (this: unknown) {
  return { limit: limitMock };
});
vi.mock("@upstash/ratelimit", () => ({
  Ratelimit: Object.assign(RatelimitConstructorMock, {
    slidingWindow: vi.fn((count: number, window: string) => ({ count, window })),
  }),
}));

describe("notesRatelimit", () => {
  it("does not construct the Ratelimit client until first use", async () => {
    await import("./rate-limit");
    expect(RatelimitConstructorMock).not.toHaveBeenCalled();
  });

  it("constructs lazily on first .limit() call and returns the result", async () => {
    vi.resetModules();
    const { notesRatelimit } = await import("./rate-limit");
    const result = await notesRatelimit.limit("user_123");
    expect(RatelimitConstructorMock).toHaveBeenCalledTimes(1);
    expect(limitMock).toHaveBeenCalledWith("user_123");
    expect(result).toEqual({ success: true });
  });
});
```

- [ ] **Step 12: Run the full suite and build**

Run: `npm test && npm run build`
Expected: all tests pass (including the updated/new ones from Steps 2, 5, 11), pristine output, build succeeds.

- [ ] **Step 13: Commit**

```bash
git add src/app/api/notes src/lib/blob.ts src/lib/rate-limit.ts src/lib/rate-limit.test.ts
git commit -m "$(cat <<'EOF'
fix: switch upload to Inngest, fix cascade-delete order, harden notes routes

- POST /api/notes now sends a note/uploaded Inngest event instead of
  using after() — Inngest's retries close the "stuck at processing
  forever" gap and satisfy the spec's retry-once-then-fail intent.
- DELETE /api/notes/[id] now deletes Summary/Quiz/Chunk before the
  Note itself, so a mid-cascade failure can't orphan Chunk documents
  a deleted note's parent no longer exists for.
- GET /api/notes excludes extractedText from the list payload.
- Blob upload sanitizes the filename component and derives
  Content-Type from the validated file type instead of the raw,
  user-supplied request header.
- pageSize is clamped to a positive floor.
- The rate limiter constructs lazily so a missing Upstash env var
  can't break GET requests that don't need rate limiting.
EOF
)"
```

---

## Definition of done for this plan

- `POST /api/notes` sends an Inngest event instead of using `after()`; the Inngest function retries up to 3 times and re-fetches file bytes from Blob (no in-memory buffer dependency across invocations).
- A note that fails extraction 3 times ends at `status: "failed"`, never stuck at `"processing"` due to a function timeout.
- `DELETE /api/notes/[id]` deletes `Summary`/`Quiz`/`Chunk` before the `Note`, so a mid-cascade failure can't orphan chunks.
- `GET /api/notes`'s list payload excludes `extractedText`; the single-note `GET` still includes it.
- Blob pathnames are sanitized against embedded path separators in filenames; stored `Content-Type` is derived from the validated file type, not the raw request.
- `pageSize` can't go negative.
- The rate limiter doesn't construct (and thus can't throw on missing env vars) until first actually used.
- `npm test` and `npm run build` both pass with zero failures.
- Both tasks committed separately.

**Next phase:** Phase 3 (RAG chat) can now trust that `Note.status`/`extractedText` reach a terminal, reliable state, and that a deleted note's chunks won't resurface in retrieval.
