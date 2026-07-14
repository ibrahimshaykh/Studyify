# Studify Next.js Rewrite — Design

**Date:** 2026-07-14
**Status:** Approved by user, ready for implementation planning

## 1. Why

The existing Studify app (MERN: Express + React/Vite + MongoDB) is live in production but has real flaws:

**Security / data isolation**
- No rate limiting on `/api/notes/*` or `/api/rag/*` — upload triggers OCR + embedding (CPU/IO heavy) and reindex re-embeds every note, both unthrottled per user (DoS/cost vector on a free-tier host).
- Zip-bomb risk in `.pptx`/`.docx` extraction — `adm-zip` decompresses fully into memory with no cap.
- OTP email bombing — `send-otp`/`resend-otp`/`forgot-password` are rate-limited per-IP (40/15min), not per-email; anyone can spam OTPs to any address.
- Non-constant-time OTP string comparison.
- No security headers (no helmet or equivalent).
- `Note` model missing an index on `userId`, inconsistent with every other model.

**Correctness**
- Malformed `:id` params throw uncaught Mongoose `CastError` → generic 500 instead of 400/404, across nearly every route.
- Dead leftover default (`Conversation.model` defaults to a Gemini model id never actually used).
- No pagination anywhere; `analytics.js` loads entire collections into Node instead of aggregating in Mongo.
- Fire-and-forget `fs.unlink` swallows all errors silently — orphaned files, no logs.

**Missing entirely**
- Zero automated tests, zero CI, across the whole repo.

**Tech/UX**
- Stack (Express + Vite/React, custom JWT+OTP auth, plain CSS/UI) doesn't match what we want going forward: Next.js, managed auth, and a polished animated UI (shadcn/ui + Aceternity UI + Magic UI).

Decision: **full rewrite**, clean slate, not an incremental migration. Old app (studify-six.vercel.app) stays live until the new one reaches feature parity and replaces it.

## 2. Scope

**In scope — full feature parity with the existing app:**
- Auth (sign-up, login, password reset, sessions)
- Notes: upload (PDF, PPTX, DOCX, TXT), OCR for scanned PDFs/images, per-user storage limits
- AI Chat (RAG): grounded Q&A over uploaded notes with cited sources, streaming responses
- Summaries: one-click, map-reduce for long docs, PDF/CSV export
- Quiz generator: MCQ/SAQ generation, scoring, feedback, explanations
- Analytics: activity charts, quiz output, study streak, AI study coach

**Explicitly out of scope for this rewrite:**
- No new features beyond what exists today (no collaborative/shared study mode, even though it's mentioned as a "possible next step" in the old README)
- No relational database migration — staying on MongoDB
- No custom auth rebuild — replaced outright by Clerk, not patched incrementally
- Version control / git workflow — handled by the user directly, not by the agent

**Constraints:**
- Just the two of you building this, no hard deadline — optimize for doing it right over doing it fast.

## 3. Architecture & stack

| Layer | Old | New |
|---|---|---|
| Framework | Express (API) + Vite/React (SPA) | **Next.js 16, App Router** — single codebase |
| Auth | Custom JWT + bcrypt + OTP email | **Clerk** (sign-up/in, sessions, password reset) |
| Database | MongoDB + Mongoose | **MongoDB Atlas + Mongoose** (same models minus `User`/`OtpCode` — Clerk owns identity; documents keyed by Clerk `userId`) |
| Vector search (RAG) | MongoDB Atlas `$vectorSearch` w/ in-memory fallback | **Same** — ported into Route Handlers/Server Actions |
| LLM | Groq primary, Cerebras fallback | **Same providers**, same fallback logic, ported over |
| File storage | Local disk (`server/uploads/`) | **Vercel Blob** — required because Vercel serverless functions have no persistent disk |
| Heavy processing (OCR + embedding indexing) | Inline, blocking the upload request, on a long-lived Railway server | **Background job** (Vercel `after()` for lighter cases; a queue like Inngest/Trigger.dev if indexing routinely exceeds ~60s) — Vercel functions have execution time caps, unlike the old always-on server |
| Hosting | Vercel (frontend) + Railway (backend) + MongoDB Atlas | **Vercel** (single app) + MongoDB Atlas |

## 4. Security & correctness fixes (built in, not bolted on)

- **Rate limiting** on notes upload, RAG reindex, and all AI endpoints (Upstash Ratelimit or Vercel's built-in), scoped per-user.
- **Zip-bomb protection** — cap decompressed size when extracting `.pptx`/`.docx`; reject oversized archives before processing.
- **OTP/email-bombing — eliminated by construction**: Clerk owns OTP/verification, so this bug class doesn't exist in the new app.
- **Zod validation** on every route — malformed IDs return proper 400s instead of an uncaught 500.
- **Index on `Note.userId`**, matching the other models.
- **Pagination** (cursor or offset) on all list endpoints.
- **Analytics via MongoDB aggregation pipelines**, not full-collection loads into Node.
- **Security headers** via Next.js middleware/config (CSP, X-Frame-Options, etc.).
- **Test coverage** for the two trickiest bits of logic: quiz JSON parsing/recovery, and multi-format text extraction (the old app had zero tests anywhere).

## 5. UI/UX

- **Direction:** Bold & Premium — dark theme, Aceternity-style spotlight/glow effects, gradient text, "premium SaaS" first impression.
- **Accent:** magenta → orange gradient, used for buttons, active states, glow effects.
- **Libraries:**
  - **shadcn/ui** — base for all functional UI (forms, tables, dashboard chrome, settings).
  - **Aceternity UI** — high-impact surfaces: landing page, hero section, auth screens.
  - **Magic UI** — micro-moments inside the app: animated streak counters, shimmer buttons on primary CTAs, animated quiz-result reveals, bento-style dashboard cards.
  - Both animation libraries build on **Tailwind + Framer Motion**.
- **Restraint rule:** heavy animation stays on marketing/landing/auth surfaces; the working dashboard (notes list, chat, quiz-taking) stays calmer so effects don't fight usability.
- **Theme modes:** **both dark and light mode**, user-toggleable, persisted. Dark is the default on first visit (not "follow system") to match the Bold & Premium first impression. Token system designed for both from day one (`darkMode: 'class'`, `dark:` variants), not light mode retrofitted later. Magenta→orange accent and Aceternity/Magic UI effects get adjusted (not just inverted) light-mode equivalents — softer glows, adjusted contrast.

## 6. Data flow

```
Upload → Vercel Blob storage → background job:
  extract text (OCR via Tesseract.js if scanned/image) → chunk → embed
  → store as Chunk docs in MongoDB
Chat → embed query → Atlas $vectorSearch top-k chunks → context → Groq/Cerebras
  → streamed, grounded answer with cited source chunks
```

## 7. Error handling

- Every route validates input with Zod before touching the DB.
- User-facing errors return structured JSON (`{ code, message }`), never raw stack traces.
- Background job failures (OCR/indexing) retry once, then surface a "processing failed — retry" state on the note instead of leaving it silently stuck (fixes the old app's silent `fs.unlink` failure pattern too — all file/job errors get logged).

## 8. Testing

- Unit tests (Vitest) for: quiz JSON parsing/recovery logic, multi-format text extraction (PDF/PPTX/DOCX/OCR routing).
- No CI/test suite existed in the old app at all — this is a net-new capability, not a port.

## 9. Open questions (none blocking — resolved during interview)

None outstanding. All major decisions (stack, auth, database, scope, visual direction, theming) were confirmed with the user during brainstorming.
