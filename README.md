<div align="center">

# 🪼 Studify

**Turn the notes you already have into grounded answers, summaries, and quizzes — powered by AI, built on your own material.**

Upload a PDF, slide deck, doc, spreadsheet, web page, or even a photo of your notes. Studify reads it, indexes it, and lets you chat with it, summarize it, quiz yourself on it, and track your progress — with every answer cited back to the exact page, slide, row, or section it came from.

[**🌐 Live demo →**](https://studyify-mu.vercel.app)

</div>

---

## Why this project exists

Studify isn't a toy CRUD app. It's a full production system with a real async pipeline, real retrieval, real rate limiting, and a UI I designed from scratch — including a custom **Three.js jellyfish-galaxy** hero scene, hand-rolled reveal animations, and a themeable design system. Every piece below is live in production right now, not a mockup.

Built and shipped iteratively with a spec → plan → implement → review workflow on every feature — the commit history reflects that discipline, not a single vibe-coded dump.

---

## ✨ What it does

| | |
|---|---|
| **📁 Notes** | Upload PDF, DOCX, PPTX, TXT, CSV, or images (JPG/PNG/WebP, OCR'd via Tesseract), or paste a public web page link. Files go straight from the browser to Vercel Blob; extraction, chunking, and embedding run as a durable background pipeline, with live progress on each note and a Retry button when something fails. |
| **💬 RAG chat** | Ask questions in natural language (English, Urdu, Roman Urdu…) and get answers grounded in *your own notes*, with inline `[S1]` citation badges that point to the exact page, slide, row range, or section. Replies render as real Markdown (headings, lists, bold, code), with citation badges injected into the rendered tree rather than the raw text. Streamed token by token, with Stop (actually cancels the request on Vercel), Retry, conversation history, a picker to limit the chat to chosen notes, and two models: **Qwen (fast responses)** and **GPT (deeper analysis)**. |
| **📝 Summaries** | One-click summaries of any note, rendered as Markdown — long documents are map-reduced in chunks, not truncated — exportable to PDF or CSV. |
| **🧠 Adaptive quizzes** | Auto-generated MCQ and short-answer quizzes from whatever you've uploaded, with instant scoring, fuzzy answer matching, and regeneration. |
| **📊 Analytics** | Real aggregation-pipeline analytics (not client-side reduce over everything): study streaks, activity heatmaps, quiz performance, and an on-demand AI study-coach summary of your own stats, rendered as Markdown. |
| **🔐 Auth** | Full Clerk integration — sign-up/sign-in, session management, account UI — wired into every API route with per-user data isolation. |
| **🎨 A designed marketing site** | Not a template. A custom React Three Fiber scene (a colorful, cursor-reactive jellyfish galaxy with drifting mini-galaxies and shooting jellyfish), theme-aware in both light and dark mode, tuned for performance on low-end devices. |

---

## 🧠 How retrieval-augmented chat works here

```
Upload / link → extract segments (page, slide, rows, section) → split → embed (Gemini) → MongoDB chunks   (ingestion, Inngest)
Question → route (chitchat / follow-up / search) → embed query → Atlas $vectorSearch (scoped to the user)
         → score threshold + rerank → numbered excerpts → stream an answer that cites [S#]                    (retrieval + generation)
```

### Ingestion

1. **Upload.** The browser asks `POST /api/notes/upload` for a short-lived Blob upload token (auth, rate limit, file type, 50 MB max, per-user storage quota are checked there), uploads the file directly to Vercel Blob, then registers it with `POST /api/notes`. The server re-checks the blob itself (`head()`), so the client can't lie about size or location. Web pages go through `POST /api/notes/url` instead.
2. **Background job.** Creating a note sends `note/ingest.requested` to Inngest. The `ingest-note` function (`src/inngest/functions/ingest-note.ts`) runs these retryable steps, at most one run per note and three in total at a time:
   - **prepare** — picks the next `ingestVersion` and marks the note as processing.
   - **extract** — downloads the file (Vercel Blob host only, no redirects, size-capped) or fetches the web page through the SSRF-safe fetcher, then runs the matching extractor. Each extractor emits **segments** with a location: PDF pages, PPTX slides, DOCX/HTML sections by heading, CSV row ranges, OCR'd image text.
   - **split** — `splitSegments` (`src/lib/rag/split.ts`): ~1,000-char chunks with 180 chars of overlap, never crossing a segment boundary, so every chunk keeps an exact location such as "p. 4", "Slide 7", or "Rows 21–40". Capped at 2,000 chunks per note.
   - **embed-batch-N** — `gemini-embedding-2` at 768 dimensions, 50 chunks per request. A 429 parks the note as "waiting" until the reset; a daily cap fails it with a friendly "Indexing limit reached, try again after …" message.
   - **finalize** — swaps the new version in and deletes the previous version's chunks. A note becomes *Ready* only here, so a re-index never shows an empty note, and a note that already had chunks stays searchable while it's re-indexed.
3. Intermediate data (segments, chunk drafts) lives in a MongoDB `ingest_artifacts` collection with a 24 h TTL. Step outputs carry only ids and counts.

### Retrieval and answering

- `POST /api/chat` saves the message, then `routeQuery` decides whether this is chitchat ("hi", "thanks" — no search), a follow-up ("explain that simpler" — rewritten into a standalone query by a small model), or a search.
- `retrieveWithTexts` (`src/lib/rag/retrieve.ts`) embeds the query and runs `$vectorSearch` with `userId` (and the chosen note ids) **inside** the search filter. It also checks ownership again after the search, and only keeps chunks from each note's live `ingestVersion`. Hits below **`RAG_MIN_SCORE` (0.81)** are dropped, then a light lexical boost and MMR reranking keep the top `RAG_TOP_K` (5) excerpts.
- The excerpts are numbered `[S1]…[Sn]` and sent as data in a `<notes>` block, never as instructions. The model is told to answer from them, cite them, say briefly when the notes don't cover the question, and reply in the student's own language and script.
- The stream sends the citations before any text, so the UI can render badges as the answer arrives. The finished reply (or the partial one, if the student pressed Stop) is saved with its citations.

### The vector index

Collection `chunks`, Atlas Vector Search index named by `VECTOR_INDEX` (default `chunk_vector_index`):

```json
{
  "fields": [
    { "type": "vector", "path": "embedding", "numDimensions": 768, "similarity": "cosine" },
    { "type": "filter", "path": "userId" },
    { "type": "filter", "path": "noteId" }
  ]
}
```

**It heals itself.** You don't need to create it by hand in any environment, production included. The first retrieval or ingestion in each server process calls `ensureVectorIndexOnce()` (`src/lib/rag/vector-index-runtime.ts`). If the index is missing, the app creates it in the background. If it exists with a different definition (for example the old 384-dim index), the app drops and recreates it. Until the index is queryable, chat says searching is unavailable and still answers greetings. This matters because production's `MONGODB_URI` is a Vercel *Sensitive* variable that no tool can read, so nobody can create the index out of band there.

- **Kill switch:** `RAG_INDEX_AUTOFIX=0` keeps creating a *missing* index but never drops a mismatched one. It only logs a warning, and you run `npm run rag:index` yourself.
- A failed attempt is retried after 60 s. A success is remembered for the life of the process, so if someone drops the index later, a redeploy or cold start recreates it.
- `npm run rag:index` creates or updates it from your machine; `npm run rag:index -- --check` only reports its state.

### Chat models and the provider fallback chain

Each of the two chat models is a **chain of three providers** (`src/lib/ai/models.ts`). A request goes to the next provider only if the current one fails **before producing any output**. Once text has streamed, an error is shown as an interrupted reply and the partial answer is kept.

| Picker label | 1st: Groq | 2nd: Cloudflare Workers AI | 3rd: Gemini |
|---|---|---|---|
| Qwen (fast responses) — default | `qwen/qwen3.8-27b` | `@cf/qwen/qwen3.8-27b` | `GEMINI_FALLBACK_MODEL` (`gemini-3.5-flash-lite`) |
| GPT (deeper analysis) | `openai/gpt-oss-120b` | `@cf/openai/gpt-oss-120b` | same |

**Why three:** every provider here runs on a free tier. Groq is fast but allows 1,000 requests/day and 8,000 tokens/minute per model. Cloudflare serves the same open-weight models, so answers stay consistent when Groq is saturated. Gemini Flash Lite (500 requests/day) is the last safety net for both models. Cerebras was the original second slot; it was removed because it retired the models the app used and its free tier started returning `402 payment required`.

- A provider with no credentials is skipped. One that answers 401/402/403 is skipped for 10 minutes. Every fallback is logged as `[ai] fallback {from, to, statusCode}`, so a silent Groq outage shows up in the logs.
- The query router uses Groq `openai/gpt-oss-20b` only. If it fails, the message is treated as a search.
- Quizzes, summaries, and insights use the Qwen chain.
- Getting credentials:
  - Groq: [console.groq.com/keys](https://console.groq.com/keys).
  - Cloudflare: your account ID is on the dashboard's Workers AI page. Create an API token with only *Workers AI Read + Edit*.
  - Gemini: an API key from [aistudio.google.com](https://aistudio.google.com/apikey). This is the same `GOOGLE_GENERATIVE_AI_API_KEY` used for embeddings.

**Students only ever see "Qwen (fast responses)" and "GPT (deeper analysis)".** Provider names and model ids are hidden on purpose (`src/lib/ai/model-ids.ts`): the provider behind a reply can change from one request to the next, and the plain labels stay true either way. Please don't "fix" this by showing the ids. The e2e suite checks that no technical model name appears on `/chat` or `/notes`.

### Limits, the daily allowance, and what students see

**Per-user rate limits** (Upstash, sliding window, `src/lib/rate-limit.ts`):

| Action | Limit |
|---|---|
| Chat messages | 30 / 15 min |
| File uploads | 20 / 15 min |
| Web page notes | 10 / hour |
| Summaries | 15 / 15 min |
| Quiz generation | 10 / 15 min |
| Insights | 20 / 15 min |

**Automatic per-student token allowance.** On top of those limits, each student has a daily token allowance for each model, shown as a meter in chat ("X of Y tokens used today · resets at …").
- **The idea:** the providers' combined free-tier capacity for the day is shared among the students who actually use chat.
- **The pool:** each model's pool is its Groq pool plus half each of the Cloudflare and Gemini pools (both models share those two providers). A provider with no credentials adds nothing.
- **The share:** the pool is divided by the number of students with a chat message in the last 6 days, but never by fewer than `ALLOWANCE_MIN_STUDENTS`. The result is clamped between `ALLOWANCE_MIN_PER_STUDENT` and `ALLOWANCE_MAX_PER_STUDENT`.
- **When it's computed:** once per UTC day, on the first request, and cached in Upstash. A changed `POOL_TOKENS_*` or `ALLOWANCE_*` value takes effect the next UTC day.
- **When it resets:** each student's usage resets at their own local midnight.
- **What counts:** chat, quizzes, summaries, and insights all draw on it. Tokens are reserved before each call and settled afterwards, so parallel requests can't overrun it. If Upstash is unreachable, generation is refused rather than left unmetered.
- **Outage handling:** every Redis-touching call (limits, the allowance, upload quota checks) fails closed with an honest `503 SERVICE_UNAVAILABLE` message instead of a bare 500 or a misleading "limit reached" — including the upload flow, where the real check now happens in the preflight quota call so the browser can see the actual error (`@vercel/blob`'s client `upload()` otherwise hides the server's error body).
- **For operators:** the `POOL_TOKENS_*` numbers describe your provider capacity, so raise them when you move to a paid tier. The `ALLOWANCE_*` values are guard rails. The arithmetic and how each default was measured are in `.env.local.example`.

**When a limit is hit**, the student sees a plain-language notice instead of an error (`src/components/chat/limit-notice.tsx`):
- **Model limit:** "Limit reached for Qwen (fast responses). Try again after 4:12 PM (in 3 minutes)." The countdown is live, Retry stays disabled until the reset, and there's a one-click link to switch to the other model.
- **Personal rate limit or daily allowance:** the same kind of notice, with the reset time. The allowance notice resets at the student's local midnight, and the model picker stays usable so they can switch to a model with allowance left.
- **Embedding/search quota:** chat still answers. A quiet notice explains: "Searching your notes is paused (limit reached) until … This answer uses general knowledge, not your notes."
- **On the notes page:** a note held up by the embedding limit shows when it will continue. If the daily cap is reached, the note shows "Indexing limit reached. Try again after …", with Retry enabled once that time passes. Uploads show the same kind of notice when the upload limit is reached.

---

## 🛠️ Tech stack

| Layer | Tech | Why |
|---|---|---|
| **Framework** | [Next.js 16](https://nextjs.org) (App Router, Turbopack) + [React 19](https://react.dev) | Server Components, streaming, one codebase for UI + API |
| **Language** | TypeScript, strict mode | Every model, route, and component is typed end-to-end |
| **Auth** | [Clerk](https://clerk.com) | Session management, sign-up/in flows, account UI — not hand-rolled JWT |
| **Database** | [MongoDB Atlas](https://www.mongodb.com/atlas) + Mongoose | Note/chunk/message/conversation/quiz/summary models, Atlas Vector Search |
| **Background jobs** | [Inngest](https://www.inngest.com/) | Durable, retryable, versioned ingestion pipeline — survives crashes and cold starts |
| **AI SDK** | [Vercel AI SDK](https://ai-sdk.dev) (`ai`, `@ai-sdk/react`) | Streaming UI messages with data parts (citations, limits), provider-agnostic models |
| **Chat inference** | [Groq](https://groq.com/) → [Cloudflare Workers AI](https://developers.cloudflare.com/workers-ai/) → [Gemini](https://ai.google.dev/) | Qwen 3.8 27B and GPT-OSS 120B with a three-provider fallback chain |
| **Embeddings** | Gemini `gemini-embedding-2` (768 dims) | Multilingual embeddings for English, Urdu, and Roman Urdu notes |
| **File storage** | [Vercel Blob](https://vercel.com/storage/blob) | Direct browser uploads; the server never buffers the file |
| **Rate limiting / usage** | [Upstash Redis](https://upstash.com/) | Per-user limits and the daily token allowance |
| **3D / animation** | [Three.js](https://threejs.org/) via [React Three Fiber](https://docs.pmnd.rs/react-three-fiber) + [drei](https://github.com/pmndrs/drei), [Framer Motion](https://www.framer.com/motion/) | The custom jellyfish-galaxy hero, scroll-driven reveals, card interactions |
| **UI components** | [shadcn/ui](https://ui.shadcn.com/) + custom [Magic UI](https://magicui.design/)-style primitives (animated gradient text, border beam, number ticker, shimmer button) | Composable, accessible, themeable — not a locked-in component kit |
| **Styling** | Tailwind CSS v4 | Design tokens for light/dark theming across the whole app |
| **Charts** | [Recharts](https://recharts.org/) | Analytics dashboards |
| **Validation** | [Zod](https://zod.dev/) | Every API input is schema-validated at the boundary |
| **Testing** | [Vitest](https://vitest.dev/) + Testing Library, [Playwright](https://playwright.dev/) | 1,250+ unit/route/component tests, plus a real-browser e2e suite |
| **File parsing** | pdf-parse, pdf-to-img, adm-zip (DOCX/PPTX), Papa Parse (CSV), Readability + linkedom (web pages), Tesseract.js (OCR), jsPDF (export) | |
| **Markdown rendering** | [react-markdown](https://github.com/remarkjs/react-markdown) | Chat, summary, and insight replies render as real Markdown, with citation badges injected into the rendered tree |
| **Hosting** | [Vercel](https://vercel.com/) | Single-platform deploy — Functions, Blob, and the app itself |

---

## 📂 Project structure

```
src/
├── app/
│   ├── (auth)/            Clerk sign-in / sign-up
│   ├── (dashboard)/       notes · chat · quizzes · summaries · analytics
│   ├── api/               route handlers (Zod-validated, rate-limited, { error: { code, message } } on failure)
│   └── page.tsx           the marketing landing page
├── components/
│   ├── marketing/         the jellyfish-galaxy hero scene, feature cards, nav, CTA
│   ├── notes/             upload (file / web URL), note rows with live status
│   ├── chat/              thread, citation badges, model + note-scope pickers, usage meter, limit notice
│   ├── ui/                shadcn primitives + custom (GlowCard, tentacle loader, ...)
│   └── magicui/           animated gradient text, border beam, number ticker
├── inngest/functions/     ingest-note: prepare → extract → split → embed batches → finalize
├── lib/
│   ├── ai/                chat model chains, embeddings, client-safe model labels, rate-limit parsing
│   ├── rag/               splitter, router, retrieval + rerank, context/prompt building, vector index
│   ├── text-extraction/   PDF / DOCX / PPTX / TXT / CSV / web page / OCR → segments
│   ├── net/               SSRF-safe fetch and IP policy for web page notes
│   ├── usage/             daily token allowance, reservations, per-user day boundaries
│   ├── chat/              UI message types, persistence, history trimming
│   └── validators/        Zod schemas
└── models/                Mongoose schemas (Note, Chunk, ChatMessage, Conversation, IngestArtifact, Quiz, Summary)
scripts/                   dev runner, vector index, RAG eval, re-index and migration rollout scripts
e2e/                       Playwright end-to-end suite and its generated fixtures
tests/fixtures/rag/        documents and golden questions for the RAG eval
```

---

## 🚀 Getting started

### Prerequisites

- Node.js 20+ (the `rag:*` scripts use `--experimental-strip-types`, so Node 22.6+ is recommended)
- A [MongoDB Atlas](https://www.mongodb.com/atlas) cluster (free M0 works; Vector Search needs Atlas)
- A [Clerk](https://clerk.com) application (free tier)
- A [Gemini API key](https://aistudio.google.com/apikey), needed for embeddings
- At least one chat provider: a [Groq](https://console.groq.com/keys) key, and optionally [Cloudflare Workers AI](https://dash.cloudflare.com/) credentials
- A [Vercel Blob](https://vercel.com/storage/blob) store and an [Upstash Redis](https://upstash.com/) database (both have free tiers; note that Upstash deletes free databases after 14 days of inactivity)

### 1. Clone & install

```bash
git clone https://github.com/ibrahimshaykh/Studyify.git
cd Studyify
npm install
```

### 2. Configure environment variables

Copy `.env.local.example` → `.env.local`. Every variable has an inline comment there; this is the map:

| Group | Variables | Notes |
|---|---|---|
| Database | `MONGODB_URI`, `MONGODB_DNS_SERVERS` | The DNS override is dev-only, for routers that refuse SRV lookups (e.g. `1.1.1.1,8.8.8.8`). |
| Auth | `NEXT_PUBLIC_CLERK_*`, `CLERK_SECRET_KEY` | |
| Storage / limits | `BLOB_READ_WRITE_TOKEN`, `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | Upstash backs both rate limits and the token allowance. |
| Background jobs | `INNGEST_EVENT_KEY`, `INNGEST_SIGNING_KEY` | Not needed locally; `npm run dev` runs the Inngest dev server. |
| Chat providers | `GROQ_API_KEY`, `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, `GEMINI_FALLBACK_MODEL` | Any provider left blank is skipped in the chain. |
| Embeddings | `GOOGLE_GENERATIVE_AI_API_KEY`, `EMBEDDING_MODEL`, `EMBEDDING_DIMS` | Changing the model or dimensions needs a re-index (below). |
| Retrieval | `VECTOR_INDEX`, `RAG_INDEX_AUTOFIX`, `RAG_MIN_SCORE`, `RAG_CONTEXT_CHARS`, `RAG_HISTORY_CHARS`, `RAG_TOP_K` | Budgets are sized for Groq's free 8,000 tokens/minute; raise them on a paid tier. |
| Allowance | `POOL_TOKENS_GROQ_FAST`, `POOL_TOKENS_GROQ_DEEP`, `POOL_TOKENS_CLOUDFLARE`, `POOL_TOKENS_GEMINI`, `ALLOWANCE_MIN_PER_STUDENT`, `ALLOWANCE_MAX_PER_STUDENT`, `ALLOWANCE_MIN_STUDENTS` | See "Limits, the daily allowance" above. |
| E2E only | `E2E_CLERK_USER_USERNAME`, `E2E_CLERK_USER_PASSWORD` | A dedicated test user on the Clerk **development** instance. Never a real account. |

### 3. Run it

```bash
npm run dev
```

This starts Next.js **and** a local Inngest dev server together (see `scripts/dev.mjs`), so background note processing works out of the box. Open **http://localhost:3000**. The vector index is created automatically on first use; to create or check it up front, run `npm run rag:index` (or `npm run rag:index -- --check`).

### 4. Run the tests

```bash
npm test            # Vitest: unit, route, and component tests (no network)
npm run test:e2e    # Playwright: real browser, real services (see below)
```

---

## 🧰 Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Next.js + the Inngest dev server |
| `npm run build` / `npm start` | Production build / serve |
| `npm test` | Vitest suite |
| `npm run test:e2e` | Playwright end-to-end suite |
| `npm run rag:index [-- --check]` | Create/update the Atlas vector index, or only report its state |
| `npm run rag:eval [-- --plan \| --min-score=0.8 \| --probes \| --out=file.json]` | Measure retrieval quality against the real index and embeddings |
| `npm run rag:reindex-all [-- --dry-run \| --yes \| --user=<id> \| --all \| --ignore-quota]` | Queue notes for re-embedding (rollout step) |
| `npm run rag:migrate-conversations [-- --dry-run \| --yes \| --user=<id>]` | Copy legacy embedded chat messages into `ChatMessage` rows (one-time rollout step) |

### Safety rails on the rollout scripts

`rag:reindex-all` and `rag:migrate-conversations` act on whatever database `MONGODB_URI` points to, so they are built to be hard to misfire:

- **The target comes first.** Both print the database name and host before anything else. Read that line before you go on.
- **Preview by default.** Without `--yes` they only report what they *would* do. `--dry-run` prints counts only.
- **`--yes` is required to act.** Narrow the run to one student with `--user=<userId>`.
- **Quota guard on re-indexing.** `rag:reindex-all` estimates the embedding requests (about one per 50 chunks per note) and refuses more than 600 in a run, because the Gemini free tier allows 1,000 a day. Narrow the run with `--user`, or pass `--ignore-quota` on a paid tier. It sends at most one event per second and needs Inngest: the local dev server when `NODE_ENV=development`, otherwise `INNGEST_EVENT_KEY`.
- **Safe to re-run.** Re-indexing a note that already has chunks keeps it *Ready* and searchable until the new version is swapped in. The conversation migration upserts by (conversation, message index), so re-runs never duplicate.

### Re-index procedure

Re-index when `EMBEDDING_MODEL`, `EMBEDDING_DIMS`, or the chunking code changes, or after deploying this pipeline over notes from the old 384-dim one.

1. **Index.** Deploy, or run locally. The app recreates the index with the new definition on first use (unless `RAG_INDEX_AUTOFIX=0`; then run `npm run rag:index`). Confirm with `npm run rag:index -- --check`.
2. **Preview.** Run `npm run rag:reindex-all -- --dry-run`, then `npm run rag:reindex-all`. Check the database line, the number of notes to queue, and the request estimate. By default only notes whose `embeddingModel` differs from `EMBEDDING_MODEL` are queued; a dimensions-only change needs `--all`.
3. **Send.** Run `npm run rag:reindex-all -- --yes`, per student with `--user=<id>` if the estimate is over the guard, spread across days on the free tier.
4. **Conversations (once).** Run `npm run rag:migrate-conversations`, read the preview, then add `--yes`.
5. **Retune.** If the embedding model, dimensions, or chunking changed, re-run `npm run rag:eval` and update `RAG_MIN_SCORE` (below).

### RAG eval and `RAG_MIN_SCORE`

`npm run rag:eval` runs the real ingestion steps on the fixtures in `tests/fixtures/rag/` (a PDF, a slide deck, a CSV, and a web page) under a throwaway `eval-<timestamp>` user. It then asks the golden questions in `golden.json` against the live Atlas index and reports:
- recall@1/5/6 of the expected page, slide, or rows
- citation validity
- off-topic citations
- with `--probes`, the chitchat false-disclaimer rate and a language-match check

Everything it writes is deleted at the end, including on Ctrl-C. It **refuses to run unless the database is a dev/test database** (`studify_dev`, or a name containing `dev`/`test`). It paces itself under the free tiers and stops on a 429. `--plan` runs only extraction and splitting, with no database or API.

**What 0.81 means:** a chunk must score at least 0.81 on Atlas's 0–1 cosine scale to be cited.
- **Tuning set** (31 English questions): the expected chunk scored 0.842–0.899.
- **Held-out set** (22 paraphrased, Urdu-script, and Roman Urdu questions not used for tuning): 0.832–0.888, with recall@6 at 100%.
- **Off-topic questions:** their best chunk scored at most 0.792. At the old provisional 0.72, every off-topic question returned six citations.
- **Margin:** any threshold from 0.80 to 0.83 keeps recall@6 ≥ 0.9 on both sets with zero off-topic citations. 0.81 sits near the middle of that gap.
- **Caveat:** the corpus is small, so re-run the eval whenever the embedding model, dimensions, or chunking change, and as real libraries grow.

---

## 🧪 End-to-end tests (Playwright)

`npm run test:e2e` drives a real browser against the real app. It starts `npm run dev`, or reuses one already running on :3000, and runs against the dev database and the real free-tier providers. Projects run serially on one worker:

- **auth** — signs in the e2e user.
- **notes** — uploads PDF, PPTX, DOCX, TXT, CSV, and PNG (OCR) and adds a web page. Every note must reach Ready with chunks. It also checks that a private address (`127.0.0.1`) is refused with a friendly message.
- **rag:**
  - plain model labels with no technical names, plus the helper line under each model and the token meter
  - a grounded CSV answer with row citations, and an on-topic follow-up
  - "hi" gets no citations
  - a web-page citation that opens in a new tab
  - scoping to one note
  - Urdu with `dir="auto"`
  - Stop mid-stream keeps the partial reply after a reload
  - a deleted note is no longer cited
  - light, dark, and 360 px screenshots
- **cleanup** — deletes every note and conversation the run created, through the app's own DELETE routes.

**Built around free-tier budgets.** The fixtures are tiny generated files, and the web page is a short Simple English Wikipedia article (about 15 chunks) rather than a long one. Chat sends are spaced at least 3.5 s apart. The `rag` project never retries, because a retry would double the chat calls and can't redo the delete test. A full run takes about 10–12 minutes and uses a few dozen embeddings. Avoid back-to-back runs on the same day: the Gemini embedding daily quota is the usual reason a run fails.

**Use a dedicated test account.** `E2E_CLERK_USER_USERNAME`/`E2E_CLERK_USER_PASSWORD` must belong to a test user on the Clerk **development** instance, with an email containing `+clerk_test` so Clerk accepts its fixed verification code. Never point it at a real student's account: the suite creates and deletes notes and conversations as that user.

---

## ☁️ Deployment

Studify deploys as a single [Vercel](https://vercel.com) project — Next.js Functions, Vercel Blob, and the app all live on one platform. Push to `main` and Vercel builds and deploys automatically; production env vars are configured in the Vercel dashboard (at minimum the database, Clerk, Blob, Upstash, Inngest, `GROQ_API_KEY`, and `GOOGLE_GENERATIVE_AI_API_KEY`; add the Cloudflare pair to enable the second fallback). The vector index needs no manual step (it self-heals on first use); after the first deploy of this pipeline, run the re-index procedure above.

**Sync Inngest after every production deploy.** This project has no Inngest–Vercel integration, so Inngest Cloud only learns about changed background functions when the app is synced. Without a sync, a renamed or new function never runs and uploads sit on "Queued…" (this happened on the first deploy of this pipeline). After each `vercel --prod`, run:

```bash
curl -X PUT https://studyify-mu.vercel.app/api/inngest   # expect {"message":"Successfully registered",...}
```

A note left in "Queued…" for 15 minutes gets a **Retry** button, so students can recover notes stranded by a missed sync.

**Testing a deployment.** `npx playwright test -c playwright.prod.config.ts` runs the e2e suite against production (or `E2E_BASE_URL`) with the e2e test account, then deletes what it created. Each run spends shared free-tier quota (about 40 embeddings and 9 chat replies), so run it sparingly.

---

## 🔒 Security & data isolation

- Every API route validates its input with Zod before touching the database.
- Every Mongo query is scoped to the signed-in user — there is no code path that reads another user's notes, chats, quizzes, or summaries. Vector search puts `userId` inside the `$vectorSearch` filter and re-checks ownership on every hit.
- Web page notes are fetched through an SSRF-hardened fetcher: private, loopback, link-local, and metadata addresses are refused (including through DNS and redirects), with size and time caps.
- Note text reaches the model only as quoted data in a `<notes>` block, with delimiter sequences neutralised, never as instructions.
- AI endpoints are rate-limited per user and metered by the daily token allowance.
- Uploaded files live in Vercel Blob, not on the server filesystem; ingestion only downloads from the app's own Blob store. Secrets and local env files are git-ignored.
- Production has its own Vercel Blob store, connected to the project's Production environment only — development and production notes never share storage.

---

## Operational notes

If uploads suddenly report "limit reached" for everyone, check that the Upstash database still exists: free databases are deleted after 14 days of inactivity. A dedicated end-to-end bug hunt against production (full regression pass, not just the pre-launch e2e suite) found and fixed a handful of issues post-launch: Inngest going out of sync after a deploy, OCR worker files not bundled on Vercel, Stop not actually cancelling the request, raw Markdown in replies, a 360 px layout squeeze, and Redis outages surfacing as a bare 500 instead of an honest message. All are fixed and verified live.

---

<div align="center">

Built solo, end-to-end: schema design, background job orchestration, retrieval pipeline, API layer, and every pixel of the UI — including the 3D scene.

</div>
