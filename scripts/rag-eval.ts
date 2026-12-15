// RAG evaluation against the real Atlas index and the real Gemini embedding API.
//
//   npm run rag:eval -- --plan                 fixtures -> segments -> chunks only (no DB, no API)
//   npm run rag:eval                           ingest fixtures, run the golden set, print metrics
//   npm run rag:eval -- --min-score=0.8        same, with RAG_MIN_SCORE overridden for this run
//   npm run rag:eval -- --probes               also run the chitchat / follow-up probes (router + chat model)
//   npm run rag:eval -- --only-probes          ingest, then run only the probes (no golden questions)
//   npm run rag:eval -- --out=results.json     also write the per-question results as JSON
//
// Ingestion runs the real pipeline steps in-process (prepare -> segments artifact -> split -> embed
// batches -> finalize) for a throwaway userId "eval-<timestamp>"; only the download/extract step is
// replaced by reading the fixture with the real extractors. Everything written is deleted in `finally` (and
// on SIGINT/SIGTERM). It refuses to run unless the database is studify_dev or its name contains dev/test.
//
// golden.json questions tagged `heldOut: true` (paraphrases, Urdu, Roman Urdu) are NOT the set the
// threshold was first tuned on: they are reported separately, and RAG_MIN_SCORE must keep both sets'
// recall@6 >= 0.9 with no off-topic citations (see the sweep's "feasible thresholds").
// Free tiers: embedding requests are paced to <= 40/min (batches <= 50 texts) and a 429 stops the run;
// chat-model calls are paced >= 3 s apart and capped at 15.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { loadEnvLocal } from "./lib/env-local.ts";
import type { Segment, Citation } from "@/lib/rag/types";
import type { HistoryTurn, Intent } from "@/lib/rag/router";
import { isArabicNotUrdu, isFalseDisclaimer } from "./lib/answer-checks.ts";
import { isDevDatabase } from "./lib/rollout.ts";

loadEnvLocal(); // before the app modules load: embeddings.ts reads EMBEDDING_DIMS at import time

const { default: AdmZip } = await import("adm-zip");
const mongoose = (await import("mongoose")).default; // CommonJS: no detectable named exports
const { Types } = mongoose;
const { generateText } = await import("ai");
const { connectDB } = await import("@/lib/db");
const { Note } = await import("@/models/note.model");
const { Chunk } = await import("@/models/chunk.model");
const { IngestArtifact } = await import("@/models/ingest-artifact.model");
const { embedQuery } = await import("@/lib/ai/embeddings");
const { isRateLimitError } = await import("@/lib/ai/rate-limit-info");
const { getChatModel, DEFAULT_MODEL_ID } = await import("@/lib/ai/models");
const { normalizeText } = await import("@/lib/text-extraction/normalize");
const { extractCsvSegments } = await import("@/lib/text-extraction/csv");
const { htmlToSegments } = await import("@/lib/text-extraction/url");
const { extractPptxSegments } = await import("@/lib/text-extraction/office");
const { splitSegments } = await import("@/lib/rag/split");
const { putArtifact } = await import("@/lib/rag/ingest-store");
const { retrieveWithTexts, listNoteTitles, RetrievalUnavailableError } = await import("@/lib/rag/retrieve");
const { routeQuery, classifyWithModel } = await import("@/lib/rag/router");
const { buildContextMessage } = await import("@/lib/rag/context");
const { buildInstructions } = await import("@/lib/rag/prompts");
const { topK } = await import("@/lib/rag/budgets");
const { prepareStep, splitStep, embedBatchStep, finalizeStep, EMBED_BATCH_SIZE } = await import(
  "@/inngest/functions/ingest-note"
);

// ---------------------------------------------------------------- config

const FIXTURES = path.join(process.cwd(), "tests", "fixtures", "rag");
const EMBED_GAP_MS = 1500; // <= 40 embedding requests / minute (free tier: 100 RPM)
const CHAT_GAP_MS = 3000; // Groq free tier: 8,000 TPM per model
const MAX_CHAT_CALLS = 15;
const K = 6;
const INDEX_WAIT_MS = 120_000;
const MAX_EVAL_CHUNKS = 60;

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(`--${name}`);
const option = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.split("=").slice(1).join("=");

const minScoreArg = option("min-score");
if (minScoreArg !== undefined) {
  if (!Number.isFinite(Number(minScoreArg))) throw new Error("--min-score must be a number");
  process.env.RAG_MIN_SCORE = minScoreArg;
}

// ---------------------------------------------------------------- fixtures

type FixtureKey = "cell-biology" | "plant-physiology" | "chemistry-elements" | "water-cycle";
type Fixture = {
  key: FixtureKey;
  title: string;
  fileType: "pdf" | "pptx" | "csv" | "html";
  sourceType: "file" | "url";
  sourceUrl?: string;
  segments: Segment[];
};

const xmlEscape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** A minimal .pptx: only what the real extractor reads (ppt/slides/slideN.xml with <a:p>/<a:t> runs). */
function buildPptx(slides: { title: string; bullets: string[] }[]): Buffer {
  const zip = new AdmZip();
  slides.forEach((s, i) => {
    const paras = [s.title, ...s.bullets].map((t) => `<a:p><a:r><a:t>${xmlEscape(t)}</a:t></a:r></a:p>`).join("");
    const xml =
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ` +
      `xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">` +
      `<p:cSld><p:spTree><p:sp><p:txBody>${paras}</p:txBody></p:sp></p:spTree></p:cSld></p:sld>`;
    zip.addFile(`ppt/slides/slide${i + 1}.xml`, Buffer.from(xml, "utf8"));
  });
  return zip.toBuffer();
}

async function loadFixtures(): Promise<Fixture[]> {
  const read = (f: string) => readFileSync(path.join(FIXTURES, f));

  const pdf = JSON.parse(read("cell-biology.pdf.json").toString("utf8")) as { title: string; pages: string[] };
  // Same shape as the PDF extractor's output: one segment per page, labelled "p. N".
  const pdfSegments: Segment[] = pdf.pages.map((text, i) => ({
    text: normalizeText(text),
    loc: { kind: "page", start: i + 1, end: i + 1, label: `p. ${i + 1}` },
  }));

  const deck = JSON.parse(read("plant-physiology.slides.json").toString("utf8")) as {
    title: string;
    slides: { title: string; bullets: string[] }[];
  };
  const pptxSegments = extractPptxSegments(buildPptx(deck.slides));

  const { segments: csvSegments } = await extractCsvSegments(read("chemistry-elements.csv"));

  const sourceUrl = "https://example.com/geography/water-cycle";
  const page = htmlToSegments(read("water-cycle.html").toString("utf8"), sourceUrl);

  return [
    { key: "cell-biology", title: pdf.title, fileType: "pdf", sourceType: "file", segments: pdfSegments },
    { key: "plant-physiology", title: deck.title, fileType: "pptx", sourceType: "file", segments: pptxSegments },
    { key: "chemistry-elements", title: "Chemistry Elements.csv", fileType: "csv", sourceType: "file", segments: csvSegments },
    { key: "water-cycle", title: page.title, fileType: "html", sourceType: "url", sourceUrl, segments: page.segments },
  ];
}

type GoldenQuestion = { question: string; expectNote: FixtureKey; expectLocLabel: string; heldOut?: boolean };
type Probe = { kind: "chitchat" | "followup"; message: string; history?: HistoryTurn[] };
type Golden = { questions: GoldenQuestion[]; negatives: { question: string; heldOut?: boolean }[]; probes: Probe[] };

// ---------------------------------------------------------------- pacing & helpers

class StopRun extends Error {}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
let lastEmbedAt = 0;
let embedRequests = 0;
async function paceEmbed(): Promise<void> {
  const wait = lastEmbedAt + EMBED_GAP_MS - Date.now();
  if (wait > 0) await sleep(wait);
  lastEmbedAt = Date.now();
  embedRequests++;
}
let lastChatAt = 0;
let chatCalls = 0;
async function paceChat(): Promise<void> {
  if (chatCalls >= MAX_CHAT_CALLS) throw new StopRun(`chat-model call cap (${MAX_CHAT_CALLS}) reached`);
  const wait = lastChatAt + CHAT_GAP_MS - Date.now();
  if (wait > 0) await sleep(wait);
  lastChatAt = Date.now();
  chatCalls++;
}

function stopOnRateLimit(err: unknown, what: string): never {
  if (isRateLimitError(err)) throw new StopRun(`${what}: rate limited (429). Stopped instead of retrying; try again later.`);
  if (err instanceof RetrievalUnavailableError && err.resetAt) {
    throw new StopRun(`${what}: embedding rate limited until ${err.resetAt}. Stopped instead of retrying.`);
  }
  if (err instanceof Error && /EMBEDDING_LIMIT/.test(err.message)) {
    throw new StopRun(`${what}: embedding rate limited (429). Stopped instead of retrying.`);
  }
  throw err;
}

const flat = (s: string) => s.replace(/\s+/g, " ").trim();
const ms = (t0: number) => performance.now() - t0;
function stats(xs: number[]): string {
  if (xs.length === 0) return "n/a";
  const s = [...xs].sort((a, b) => a - b);
  const q = (p: number) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
  const mean = s.reduce((a, b) => a + b, 0) / s.length;
  return `n=${s.length} mean=${mean.toFixed(0)} p50=${q(0.5).toFixed(0)} p95=${q(0.95).toFixed(0)} max=${s[s.length - 1].toFixed(0)} ms`;
}
const pct = (n: number, d: number) => (d === 0 ? "n/a" : `${((100 * n) / d).toFixed(1)}% (${n}/${d})`);

// ---------------------------------------------------------------- plan

function plan(fixtures: Fixture[]): number {
  let total = 0;
  for (const f of fixtures) {
    const { chunks } = splitSegments(f.segments);
    total += chunks.length;
    console.log(`\n${f.key} "${f.title}" (${f.fileType}): ${f.segments.length} segments -> ${chunks.length} chunks`);
    for (const c of chunks) console.log(`  #${c.chunkIndex} [${c.loc.label || "(none)"}] ${c.text.length} chars: ${flat(c.text).slice(0, 70)}`);
  }
  console.log(`\nTotal chunks: ${total} (cap ${MAX_EVAL_CHUNKS})`);
  return total;
}

// ---------------------------------------------------------------- ingestion (real pipeline steps)

type Ingested = { fixture: Fixture; noteId: string; chunkCount: number; embedMs: number[] };

async function ingest(userId: string, f: Fixture, created: string[]): Promise<Ingested> {
  const fullText = f.segments.map((s) => s.text).join("\n\n");
  const note = await Note.create({
    userId,
    title: f.title,
    storageKey: f.sourceUrl ?? `eval://${f.key}`,
    fileType: f.fileType,
    sourceType: f.sourceType,
    ...(f.sourceUrl ? { sourceUrl: f.sourceUrl } : {}),
    sizeBytes: Buffer.byteLength(fullText),
    status: "processing",
    stage: "queued",
  });
  const noteId = String(note._id);
  created.push(noteId);
  const ctx = { noteId, userId };

  const prep = await prepareStep(ctx);
  if (!prep) throw new Error(`prepare skipped for ${f.key}`);
  const { version } = prep;
  // In place of extractStep (which downloads from Blob): the same artifact and note fields it writes.
  await putArtifact(noteId, version, "segments", f.segments);
  await Note.updateOne({ _id: noteId, userId }, { $set: { extractedText: fullText } });

  const split = await splitStep(ctx, version, false);
  if (!split) throw new Error(`split skipped for ${f.key}`);
  const embedMs: number[] = [];
  const batches = Math.ceil(split.chunkCount / EMBED_BATCH_SIZE);
  for (let i = 0; i < batches; i++) {
    await paceEmbed();
    const t0 = performance.now();
    try {
      await embedBatchStep(ctx, version, i);
    } catch (err) {
      stopOnRateLimit(err, `embedding ${f.key} batch ${i}`);
    }
    embedMs.push(ms(t0));
  }
  const fin = await finalizeStep(ctx, version, split);
  if (!fin) throw new Error(`finalize skipped for ${f.key}`);
  return { fixture: f, noteId, chunkCount: fin.chunkCount, embedMs };
}

function vectorSearchStage(queryVector: number[], userId: string, limit: number) {
  return {
    $vectorSearch: {
      index: process.env.VECTOR_INDEX || "chunk_vector_index",
      path: "embedding",
      queryVector,
      numCandidates: 200,
      limit,
      filter: { userId },
    },
  };
}

/** Atlas indexes new documents asynchronously: wait until every chunk of this run is searchable. */
async function waitUntilSearchable(userId: string, total: number): Promise<number> {
  const probe = await Chunk.findOne({ userId }).select("embedding").lean();
  if (!probe) throw new Error("no chunks were written");
  const t0 = performance.now();
  for (;;) {
    const hits = await Chunk.aggregate([vectorSearchStage(probe.embedding as number[], userId, total), { $project: { _id: 1 } }]);
    if (hits.length >= total) return ms(t0);
    if (ms(t0) > INDEX_WAIT_MS) throw new StopRun(`index did not show all ${total} chunks within ${INDEX_WAIT_MS} ms`);
    await sleep(1000);
  }
}

// ---------------------------------------------------------------- golden set

type RawHit = { noteId: unknown; loc?: { label?: string }; score: number };
type QuestionResult = {
  question: string;
  heldOut: boolean;
  expectNote: string | null;
  expectLocLabel: string | null;
  rawRank: number | null; // 1-based rank of the expected location in the raw $vectorSearch results
  rankAt: number | null; // 1-based position of the expected location in the citations
  noteRankAt: number | null; // 1-based position of the first citation from the expected note
  expectedScore: number | null; // best raw score of a chunk at the expected location (top 24)
  bestOtherScore: number | null; // best raw score of any other chunk
  citations: { id: string; note: string; locLabel: string; score: number; valid: boolean }[];
  embedMs: number;
  searchMs: number;
  retrieveMs: number;
};

type ChunkRef = { label: string; text: string };

async function runQuestion(
  userId: string,
  q: { question: string; expectNote?: FixtureKey; expectLocLabel?: string; heldOut?: boolean },
  notes: Map<string, Ingested>,
  chunksByNote: Map<string, ChunkRef[]>,
): Promise<QuestionResult> {
  const keyOf = (noteId: string) => notes.get(noteId)?.fixture.key ?? `foreign:${noteId}`;
  const expected = (noteId: string, label: string) => keyOf(noteId) === q.expectNote && label === q.expectLocLabel;

  // 1) Raw scores (no threshold): the expected location's score and the best other score.
  await paceEmbed();
  let t0 = performance.now();
  let qv: number[];
  try {
    qv = await embedQuery(q.question);
  } catch (err) {
    stopOnRateLimit(err, `embedding "${q.question}"`);
  }
  const embedMs = ms(t0);
  t0 = performance.now();
  const raw = await Chunk.aggregate<RawHit>([
    vectorSearchStage(qv, userId, 24),
    { $project: { _id: 0, noteId: 1, loc: 1, score: { $meta: "vectorSearchScore" } } },
  ]);
  const searchMs = ms(t0);
  let expectedScore: number | null = null;
  let bestOtherScore: number | null = null;
  let rawRank: number | null = null;
  raw.forEach((h, i) => {
    if (q.expectNote && expected(String(h.noteId), h.loc?.label ?? "")) {
      expectedScore = Math.max(expectedScore ?? 0, h.score);
      rawRank ??= i + 1;
    } else {
      bestOtherScore = Math.max(bestOtherScore ?? 0, h.score);
    }
  });

  // 2) The app's retrieval (threshold, live-version filter, rerank, k).
  await paceEmbed();
  t0 = performance.now();
  let citations: Citation[] = [];
  try {
    ({ citations } = await retrieveWithTexts({ userId, query: q.question, k: K }));
  } catch (err) {
    stopOnRateLimit(err, `retrieving "${q.question}"`);
  }
  const retrieveMs = ms(t0);

  const checked = citations.map((c, i) => {
    const refs = chunksByNote.get(c.noteId) ?? [];
    const snippet = c.snippet.replace(/…$/, "");
    const valid =
      notes.has(c.noteId) &&
      c.id === `S${i + 1}` &&
      c.sourceName === notes.get(c.noteId)!.fixture.title &&
      refs.some((r) => r.label === c.locLabel && flat(r.text).startsWith(snippet));
    return { id: c.id, note: keyOf(c.noteId), locLabel: c.locLabel, score: Number(c.score.toFixed(4)), valid };
  });
  const rank = citations.findIndex((c) => expected(c.noteId, c.locLabel));
  const noteRank = citations.findIndex((c) => keyOf(c.noteId) === q.expectNote);
  return {
    question: q.question,
    heldOut: q.heldOut === true,
    expectNote: q.expectNote ?? null,
    expectLocLabel: q.expectLocLabel ?? null,
    rawRank,
    rankAt: rank >= 0 ? rank + 1 : null,
    noteRankAt: noteRank >= 0 ? noteRank + 1 : null,
    expectedScore,
    bestOtherScore,
    citations: checked,
    embedMs,
    searchMs,
    retrieveMs,
  };
}

// ---------------------------------------------------------------- probes (router + chat chain)

// Disclaimer and language checks (EN, Urdu script, Roman Urdu, Arabic): scripts/lib/answer-checks.ts.

type ProbeResult = {
  kind: string;
  message: string;
  intent: Intent;
  query: string;
  citations: number;
  routerCalled: boolean;
  falseDisclaimer: boolean;
  languageMismatch: boolean; // mostly Arabic-script but Arabic, not Urdu
  citationIdsValid: boolean;
  answer: string;
};

async function runProbe(userId: string, p: Probe, noteTitles: string[]): Promise<ProbeResult> {
  const history = p.history ?? [];
  let routerCalled = false;
  const { intent, query } = await routeQuery(
    { message: p.message, history },
    {
      classify: async (input, signal, meter) => {
        routerCalled = true;
        await paceChat();
        return classifyWithModel(input, signal, meter);
      },
      // The pacing wait is part of this call here, so allow it on top of the app's 2 s budget.
      timeoutMs: 2000 + CHAT_GAP_MS,
    },
  );

  let citations: Citation[] = [];
  let texts = new Map<string, string>();
  let unavailable = false;
  if (intent !== "chitchat") {
    await paceEmbed();
    try {
      ({ citations, texts } = await retrieveWithTexts({ userId, query, k: topK() }));
    } catch (err) {
      if (!(err instanceof RetrievalUnavailableError)) throw err;
      if (err.resetAt) stopOnRateLimit(err, `probe "${p.message}"`);
      unavailable = true;
    }
  }

  const instructions = buildInstructions({
    intent,
    hasHits: citations.length > 0,
    noteTitles,
    retrievalUnavailable: unavailable && citations.length === 0,
  });
  const context = buildContextMessage(citations, texts);
  const messages = [
    ...history.map((h) =>
      h.role === "user" ? { role: "user" as const, content: h.text } : { role: "assistant" as const, content: h.text },
    ),
    ...(context ? [{ role: "user" as const, content: context }] : []),
    { role: "user" as const, content: p.message },
  ];
  await paceChat();
  let answer = "";
  try {
    const out = await generateText({
      model: getChatModel(DEFAULT_MODEL_ID),
      instructions,
      messages,
      temperature: 0.3,
      maxOutputTokens: 800,
    });
    answer = out.text;
  } catch (err) {
    stopOnRateLimit(err, `probe "${p.message}"`);
  }
  const ids = [...answer.matchAll(/\[S(\d+)\]/g)].map((m) => Number(m[1]));
  return {
    kind: p.kind,
    message: p.message,
    intent,
    query,
    citations: citations.length,
    routerCalled,
    falseDisclaimer: isFalseDisclaimer(answer),
    languageMismatch: isArabicNotUrdu(answer),
    citationIdsValid: ids.every((n) => n >= 1 && n <= citations.length),
    answer,
  };
}

// ---------------------------------------------------------------- report

const T_MIN = 0.6;
const T_MAX = 0.9;

/** Approximate recall@6 at threshold t: the expected location ranks in the raw top 6 and scores >= t. */
const passesAt = (r: QuestionResult, t: number) => r.rawRank !== null && r.rawRank <= K && (r.expectedScore ?? 0) >= t;
const negHitAt = (r: QuestionResult, t: number) => Math.max(r.expectedScore ?? 0, r.bestOtherScore ?? 0) >= t;

function sweep(results: QuestionResult[], negatives: QuestionResult[]) {
  const tune = results.filter((r) => !r.heldOut);
  const held = results.filter((r) => r.heldOut);
  console.log("\nScore sweep (raw $vectorSearch scores, top 24; recall = expected location in raw top 6 and >= t):");
  console.log("  t    | tuning recall@6      | held-out recall@6    | off-topic with a chunk >= t");
  const feasible: number[] = [];
  for (let i = 0; T_MIN + i * 0.01 <= T_MAX + 1e-9; i++) {
    const t = Number((T_MIN + i * 0.01).toFixed(2));
    const a = tune.filter((r) => passesAt(r, t)).length;
    const b = held.filter((r) => passesAt(r, t)).length;
    const c = negatives.filter((r) => negHitAt(r, t)).length;
    if (a >= 0.9 * tune.length && b >= 0.9 * held.length && c === 0) feasible.push(t);
    console.log(`  ${t.toFixed(2)} | ${pct(a, tune.length).padEnd(20)} | ${pct(b, held.length).padEnd(20)} | ${pct(c, negatives.length)}`);
  }
  const fmt = (xs: number[]) => {
    const v = [...xs].sort((x, y) => x - y);
    return v.length ? `min=${v[0].toFixed(3)} p10=${v[Math.floor(v.length / 10)].toFixed(3)} p50=${v[Math.floor(v.length / 2)].toFixed(3)} max=${v[v.length - 1].toFixed(3)}` : "n/a";
  };
  console.log(`  tuning expected-location scores:   ${fmt(tune.map((r) => r.expectedScore ?? 0))}`);
  console.log(`  held-out expected-location scores: ${fmt(held.map((r) => r.expectedScore ?? 0))}`);
  console.log(`  off-topic best scores:             ${fmt(negatives.map((r) => Math.max(r.expectedScore ?? 0, r.bestOtherScore ?? 0)))}`);
  console.log(
    feasible.length
      ? `  feasible thresholds (both recall@6 >= 0.9, 0 off-topic): ${feasible[0].toFixed(2)}-${feasible[feasible.length - 1].toFixed(2)}`
      : "  feasible thresholds: NONE (recall@6 >= 0.9 on both sets and 0 off-topic can't both hold): pick a compromise",
  );
}

// ---------------------------------------------------------------- main

async function main(): Promise<void> {
  const fixtures = await loadFixtures();
  if (flag("plan")) {
    plan(fixtures);
    return;
  }
  const total = fixtures.reduce((n, f) => n + splitSegments(f.segments).chunks.length, 0);
  if (total > MAX_EVAL_CHUNKS) throw new Error(`fixtures make ${total} chunks (cap ${MAX_EVAL_CHUNKS}); keep the eval corpus small`);

  const golden = JSON.parse(readFileSync(path.join(FIXTURES, "golden.json"), "utf8")) as Golden;
  const userId = `eval-${Date.now()}`;
  const created: string[] = [];
  console.log(`userId ${userId}; RAG_MIN_SCORE=${process.env.RAG_MIN_SCORE ?? "(default)"}; k=${K}; ${total} chunks`);

  await connectDB();
  const dbName = mongoose.connection.name;
  if (!isDevDatabase(dbName)) {
    await mongoose.disconnect();
    throw new Error(`refusing to write eval data to database "${dbName}": use studify_dev or a database whose name contains dev or test`);
  }
  console.log(`database ${dbName} on ${mongoose.connection.host}`);

  // Only what this run created: the throwaway user's chunks and notes, and their ingest artifacts.
  let cleaning: Promise<void> | null = null;
  const cleanup = () =>
    (cleaning ??= (async () => {
      const objectIds = created.map((id) => new Types.ObjectId(id));
      await Chunk.deleteMany({ userId });
      await IngestArtifact.deleteMany({ noteId: { $in: objectIds } });
      await Note.deleteMany({ userId });
      const left =
        (await Chunk.countDocuments({ userId })) +
        (await Note.countDocuments({ userId })) +
        (await IngestArtifact.countDocuments({ noteId: { $in: objectIds } }));
      console.log(`\ncleanup: ${left} documents left for ${userId}`);
      await mongoose.disconnect();
    })());
  const onSignal = (signal: string) => {
    console.error(`\n${signal}: cleaning up before exit...`);
    void cleanup().finally(() => process.exit(130));
  };
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);

  try {
    // Ingest
    const notes = new Map<string, Ingested>();
    const ingestEmbedMs: number[] = [];
    for (const f of fixtures) {
      const r = await ingest(userId, f, created);
      notes.set(r.noteId, r);
      ingestEmbedMs.push(...r.embedMs);
      console.log(`ingested ${f.key}: ${r.chunkCount} chunks`);
    }
    const chunkDocs = await Chunk.find({ userId }).select("noteId loc text").lean();
    const chunksByNote = new Map<string, ChunkRef[]>();
    for (const c of chunkDocs) {
      const list = chunksByNote.get(String(c.noteId)) ?? [];
      list.push({ label: c.loc?.label ?? "", text: c.text });
      chunksByNote.set(String(c.noteId), list);
    }
    const waited = await waitUntilSearchable(userId, chunkDocs.length);
    console.log(`all ${chunkDocs.length} chunks searchable after ${waited.toFixed(0)} ms`);

    // Golden questions and negatives
    const onlyProbes = flag("only-probes");
    const results: QuestionResult[] = [];
    for (const q of onlyProbes ? [] : golden.questions) {
      const r = await runQuestion(userId, q, notes, chunksByNote);
      results.push(r);
      const mark = (r.rankAt ? `hit@${r.rankAt}` : "MISS") + (r.heldOut ? "*" : "");
      console.log(`  ${mark.padEnd(7)} exp=${r.expectedScore?.toFixed(3) ?? "-"} other=${r.bestOtherScore?.toFixed(3) ?? "-"} n=${r.citations.length}  ${q.question}`);
    }
    const negatives: QuestionResult[] = [];
    for (const q of onlyProbes ? [] : golden.negatives) {
      const r = await runQuestion(userId, q, notes, chunksByNote);
      negatives.push(r);
      console.log(`  neg    best=${r.bestOtherScore?.toFixed(3) ?? "-"} n=${r.citations.length}  ${q.question}`);
    }

    // Probes
    const probes: ProbeResult[] = [];
    if (flag("probes") || onlyProbes) {
      const titles = await listNoteTitles(userId);
      for (const p of golden.probes) {
        const r = await runProbe(userId, p, titles);
        probes.push(r);
        console.log(
          `  probe ${r.kind.padEnd(8)} intent=${r.intent.padEnd(8)} router=${r.routerCalled ? "y" : "n"} cites=${r.citations} ` +
            `disclaimer=${r.falseDisclaimer ? "YES" : "no"} arabic=${r.languageMismatch ? "YES" : "no"} ids=${r.citationIdsValid ? "ok" : "BAD"}  ${JSON.stringify(r.message)}` +
            (r.kind === "followup" ? ` -> ${JSON.stringify(r.query)}` : ""),
        );
      }
    }

    // Metrics
    const tune = results.filter((r) => !r.heldOut);
    const held = results.filter((r) => r.heldOut);
    const at = (set: QuestionResult[], k: number) => set.filter((r) => r.rankAt !== null && r.rankAt <= k).length;
    const noteAt6 = (set: QuestionResult[]) => set.filter((r) => r.noteRankAt !== null).length;
    const allCites = [...results, ...negatives].flatMap((r) => r.citations);
    const validCites = allCites.filter((c) => c.valid).length;
    const answersAllValid = results.filter((r) => r.citations.length > 0 && r.citations.every((c) => c.valid)).length;
    const answered = results.filter((r) => r.citations.length > 0).length;
    const negWithHits = negatives.filter((r) => r.citations.length > 0).length;

    console.log("\n=== RAG eval ===");
    console.log(`RAG_MIN_SCORE              ${process.env.RAG_MIN_SCORE ?? "(default)"}`);
    for (const [label, set] of [["tuning", tune], ["held-out", held], ["all", results]] as const) {
      console.log(
        `${(label + " set").padEnd(15)}recall@1 ${pct(at(set, 1), set.length)}, recall@5 ${pct(at(set, 5), set.length)}, ` +
          `recall@6 ${pct(at(set, 6), set.length)}, note recall@6 ${pct(noteAt6(set), set.length)}`,
      );
    }
    console.log(`citation validity          ${pct(validCites, allCites.length)} of citations; ${pct(answersAllValid, answered)} of answered questions all-valid`);
    console.log(`negatives with citations   ${pct(negWithHits, negatives.length)}`);
    if (probes.length) {
      const fd = probes.filter((p) => p.falseDisclaimer).length;
      console.log(`false-disclaimer rate      ${pct(fd, probes.length)}`);
      console.log(`Arabic-not-Urdu replies    ${pct(probes.filter((p) => p.languageMismatch).length, probes.length)}`);
      console.log(`probe [S#] ids valid       ${pct(probes.filter((p) => p.citationIdsValid).length, probes.length)}`);
      console.log(`chat-model calls           ${chatCalls}`);
    }
    console.log(`embedding requests         ${embedRequests}`);
    console.log(`latency embedQuery         ${stats([...results, ...negatives].map((r) => r.embedMs))}`);
    console.log(`latency embed batch        ${stats(ingestEmbedMs)}`);
    console.log(`latency $vectorSearch      ${stats([...results, ...negatives].map((r) => r.searchMs))}`);
    console.log(`latency retrieveWithTexts  ${stats([...results, ...negatives].map((r) => r.retrieveMs))}`);
    if (results.length) sweep(results, negatives);

    const out = option("out");
    if (out) {
      writeFileSync(out, JSON.stringify({ userId, minScore: process.env.RAG_MIN_SCORE ?? null, results, negatives, probes }, null, 2));
      console.log(`\nresults written to ${out}`);
    }
  } finally {
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
    await cleanup();
  }
}

main().catch((err) => {
  if (err instanceof StopRun) {
    console.error(`\nSTOPPED: ${err.message}`);
  } else {
    console.error(err instanceof Error ? err.message : String(err));
  }
  process.exitCode = 1;
});
