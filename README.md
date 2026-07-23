<div align="center">

# 🪼 Studify

**Turn the notes you already have into grounded answers, summaries, and quizzes — powered by AI, built on your own material.**

Upload a PDF, slide deck, doc, or even a photo of your notes. Studify reads it, indexes it, and lets you chat with it, summarize it, quiz yourself on it, and track your progress — with every answer cited back to the exact note it came from.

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
| **📁 Notes** | Upload PDF, DOCX, PPTX, TXT, or images (JPG/PNG/WebP, OCR'd via Tesseract). Text extraction and chunking run as a durable background pipeline — uploads don't block, and failed jobs retry automatically. |
| **💬 RAG chat** | Ask questions in natural language and get answers grounded in *your own notes*, with the source chunks cited under every reply. Streamed token-by-token, with a model picker (Llama 3.1 8B / 3.3 70B via Groq or Cerebras). |
| **📝 Summaries** | One-click summaries of any note — long documents are map-reduced in chunks, not truncated — exportable to PDF or CSV. |
| **🧠 Adaptive quizzes** | Auto-generated MCQ and short-answer quizzes from whatever you've uploaded, with instant scoring, fuzzy answer matching, and regeneration. |
| **📊 Analytics** | Real aggregation-pipeline analytics (not client-side reduce over everything): study streaks, activity heatmaps, quiz performance, and an on-demand AI study-coach summary of your own stats. |
| **🔐 Auth** | Full Clerk integration — sign-up/sign-in, session management, account UI — wired into every API route with per-user data isolation. |
| **🎨 A designed marketing site** | Not a template. A custom React Three Fiber scene (a colorful, cursor-reactive jellyfish galaxy with drifting mini-galaxies and shooting jellyfish), theme-aware in both light and dark mode, tuned for performance on low-end devices. |

---

## 🧠 How retrieval-augmented chat actually works here

```
Upload → extract text (PDF/DOCX/PPTX/TXT/OCR) → chunk → embed → store in MongoDB      (indexing, async via Inngest)
Question → embed the query → vector similarity search over your chunks → inject as
           context → stream an LLM answer, cited back to source                       (retrieval + generation)
```

- Text is split into overlapping chunks and embedded locally with a sentence-transformer (`@huggingface/transformers`, no external embeddings API, no per-call cost).
- Indexing runs as a background job via **Inngest** — the upload response returns instantly, and a durable, retryable pipeline (extract → chunk → embed → persist) finishes the job even if a step fails.
- Retrieval does a real vector similarity search over the user's own chunks in MongoDB, not a client-side loop over every document — it's scoped, filtered, and fast at scale.
- The LLM only ever gets context from chunks it retrieved, so answers are traceable to a real source, not the model's imagination.

---

## 🛠️ Tech stack

| Layer | Tech | Why |
|---|---|---|
| **Framework** | [Next.js 16](https://nextjs.org) (App Router, Turbopack) + [React 19](https://react.dev) | Server Components, streaming, one codebase for UI + API |
| **Language** | TypeScript, strict mode | Every model, route, and component is typed end-to-end |
| **Auth** | [Clerk](https://clerk.com) | Session management, sign-up/in flows, account UI — not hand-rolled JWT |
| **Database** | [MongoDB](https://www.mongodb.com/) + Mongoose | Note/chunk/conversation/quiz/summary models, vector search on embeddings |
| **Background jobs** | [Inngest](https://www.inngest.com/) | Durable, retryable async pipeline for note processing — survives crashes and cold starts |
| **AI inference** | [Groq](https://groq.com/) + [Cerebras](https://cerebras.ai/) | Llama 3.1 8B / 3.3 70B, streamed responses, provider fallback |
| **Embeddings** | `@huggingface/transformers` | Local sentence-transformer inference — no external embeddings API |
| **File storage** | [Vercel Blob](https://vercel.com/storage/blob) | Uploaded note files |
| **Rate limiting** | [Upstash Redis](https://upstash.com/) | Per-user limits on auth-adjacent and AI endpoints |
| **3D / animation** | [Three.js](https://threejs.org/) via [React Three Fiber](https://docs.pmnd.rs/react-three-fiber) + [drei](https://github.com/pmndrs/drei), [Framer Motion](https://www.framer.com/motion/) | The custom jellyfish-galaxy hero, scroll-driven reveals, card interactions |
| **UI components** | [shadcn/ui](https://ui.shadcn.com/) + custom [Magic UI](https://magicui.design/)-style primitives (animated gradient text, border beam, number ticker, shimmer button) | Composable, accessible, themeable — not a locked-in component kit |
| **Styling** | Tailwind CSS v4 | Design tokens for light/dark theming across the whole app |
| **Charts** | [Recharts](https://recharts.org/) | Analytics dashboards |
| **Validation** | [Zod](https://zod.dev/) | Every API input is schema-validated at the boundary |
| **Testing** | [Vitest](https://vitest.dev/) + Testing Library | 70+ test files across models, routes, RAG pipeline, and UI logic |
| **File parsing** | pdf-parse, pdf-to-img, adm-zip (DOCX/PPTX), Tesseract.js (OCR), jsPDF (export) | |
| **Hosting** | [Vercel](https://vercel.com/) | Single-platform deploy — Functions, Blob, and the app itself |

---

## 📂 Project structure

```
src/
├── app/
│   ├── (auth)/            Clerk sign-in / sign-up
│   ├── (dashboard)/       notes · chat · quizzes · summaries · analytics
│   ├── api/               REST-ish route handlers (Zod-validated, rate-limited)
│   └── page.tsx            the marketing landing page
├── components/
│   ├── marketing/          the jellyfish-galaxy hero scene, feature cards, nav, CTA
│   ├── dashboard/          app shell, sidebar, charts
│   ├── ui/                 shadcn primitives + custom (GlowCard, tentacle loader, ...)
│   └── magicui/            animated gradient text, border beam, number ticker
├── inngest/functions/      durable note-processing pipeline (extract → chunk → embed)
├── lib/
│   ├── rag/                chunking + retrieval
│   ├── text-extraction/    PDF / DOCX / PPTX / TXT / OCR
│   ├── analytics/          aggregation-pipeline queries
│   ├── ai-providers.ts     Groq/Cerebras streaming client
│   └── validators/         Zod schemas
└── models/                  Mongoose schemas (Note, Chunk, Conversation, Quiz, Summary)
```

---

## 🚀 Getting started

### Prerequisites

- Node.js 20+
- A [MongoDB](https://www.mongodb.com/atlas) database (Atlas free tier works)
- A [Clerk](https://clerk.com) application (free tier)
- A [Groq](https://console.groq.com/keys) and/or [Cerebras](https://cloud.cerebras.ai/) API key
- A [Vercel Blob](https://vercel.com/storage/blob) store and an [Upstash Redis](https://upstash.com/) database (both have free tiers)

### 1. Clone & install

```bash
git clone https://github.com/ibrahimshaykh/Studyify.git
cd Studyify
npm install
```

### 2. Configure environment variables

Copy `.env.local.example` → `.env.local` and fill in:

```env
MONGODB_URI=mongodb+srv://<user>:<password>@<cluster>.mongodb.net/studify

NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=
CLERK_SECRET_KEY=

BLOB_READ_WRITE_TOKEN=
UPSTASH_REDIS_REST_URL=
UPSTASH_REDIS_REST_TOKEN=

INNGEST_EVENT_KEY=
INNGEST_SIGNING_KEY=

GROQ_API_KEY=
CEREBRAS_API_KEY=
VECTOR_INDEX=chunk_vector_index
```

> **MongoDB Atlas vector search:** create a vector search index named `chunk_vector_index` on the `chunks` collection, with `userId` as a filterable field — retrieval silently falls back to unscoped search otherwise.

### 3. Run it

```bash
npm run dev
```

This starts Next.js **and** a local Inngest dev server together (see `scripts/dev.mjs`), so background note processing works out of the box. Open **http://localhost:3000**.

### 4. Run the tests

```bash
npm test
```

---

## ☁️ Deployment

Studify deploys as a single [Vercel](https://vercel.com) project — Next.js Functions, Vercel Blob, and the app all live on one platform. Push to `main` and Vercel builds and deploys automatically; production env vars are configured in the Vercel dashboard.

---

## 🔒 Security & data isolation

- Every API route validates its input with Zod before touching the database.
- Every Mongo query is scoped to `req.auth().userId` — there is no code path that reads another user's notes, chats, quizzes, or summaries.
- Auth-adjacent and AI endpoints are rate-limited per user via Upstash.
- Uploaded files live in Vercel Blob, not on the server filesystem; secrets and local env files are git-ignored.

---

<div align="center">

Built solo, end-to-end: schema design, background job orchestration, retrieval pipeline, API layer, and every pixel of the UI — including the 3D scene.

</div>
