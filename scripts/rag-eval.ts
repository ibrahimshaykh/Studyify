// RAG evaluation against the real Atlas index and the real Gemini embedding API.
//
//   npm run rag:eval -- --plan                 fixtures -> segments -> chunks only (no DB, no API)
//   npm run rag:eval                           ingest fixtures, run the golden set, print metrics
//   npm run rag:eval -- --min-score=0.8        same, with RAG_MIN_SCORE overridden for this run
//   npm run rag:eval -- --probes               also run the chitchat / follow-up probes (router + chat model)
//   npm run rag:eval -- --out=results.json     also write the per-question results as JSON
//
// Ingestion runs the real pipeline steps in-process (prepare -> segments artifact -> split -> embed
// batches -> finalize) for a throwaway userId "eval-<timestamp>"; only the download/extract step is
// replaced by reading the fixture with the real extractors. Everything written is deleted in `finally`.
// Free tiers: embedding requests are paced to <= 40/min (batches <= 50 texts) and a 429 stops the run;
// chat-model calls are paced >= 3 s apart and capped at 15.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { loadEnvLocal } from "./lib/env-local.ts";
import type { Segment, Citation } from "@/lib/rag/types";
import type { HistoryTurn, Intent } from "@/lib/rag/router";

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

type GoldenQuestion = { question: string; expectNote: FixtureKey; expectLocLabel: string };
type Probe = { kind: "chitchat" | "followup"; message: string; history?: HistoryTurn[] };
type Golden = { questions: GoldenQuestion[]; negatives: { question: string }[]; probes: Probe[] };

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
  expectNote: string | null;
  expectLocLabel: string | null;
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
  q: { question: string; expectNote?: FixtureKey; expectLocLabel?: string },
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
  for (const h of raw) {
    if (q.expectNote && expected(String(h.noteId), h.loc?.label ?? "")) expectedScore = Math.max(expectedScore ?? 0, h.score);
    else bestOtherScore = Math.max(bestOtherScore ?? 0, h.score);
  }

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
    expectNote: q.expectNote ?? null,
    expectLocLabel: q.expectLocLabel ?? null,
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

const DISCLAIMER = new RegExp(
  [
    "couldn['’]?t find",
    "could not find",
    "can['’]?t find",
    "cannot find",
    "(?:isn['’]?t|is not|wasn['’]?t|was not|aren['’]?t|are not) (?:in|covered in|mentioned in) your notes",
    "not (?:found )?in your notes",
    "no relevant notes",
    "your notes don['’]?t",
    "your notes do not",
    "don['’]?t have (?:any )?(?:notes|information)",
    "do not have (?:any )?(?:notes|information)",
  ].join("|"),
  "i",
);

type ProbeResult = {
  kind: string;
  message: string;
  intent: Intent;
  query: string;
  citations: number;
  routerCalled: boolean;
  falseDisclaimer: boolean;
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
    falseDisclaimer: DISCLAIMER.test(answer),
    citationIdsValid: ids.every((n) => n >= 1 && n <= citations.length),
    answer,
  };
}

// ---------------------------------------------------------------- report

function sweep(results: QuestionResult[], negatives: QuestionResult[]) {
  console.log("\nScore sweep (raw $vectorSearch scores, top 24):");
  console.log("  threshold | expected location >= t | negatives with any chunk >= t");
  for (let t = 0.6; t <= 0.9001; t += 0.01) {
    const pass = results.filter((r) => (r.expectedScore ?? 0) >= t).length;
    const neg = negatives.filter((r) => Math.max(r.expectedScore ?? 0, r.bestOtherScore ?? 0) >= t).length;
    console.log(`  ${t.toFixed(2)}      | ${pct(pass, results.length).padEnd(22)} | ${pct(neg, negatives.length)}`);
  }
  const exp = results.map((r) => r.expectedScore ?? 0).sort((a, b) => a - b);
  const negMax = negatives.map((r) => r.bestOtherScore ?? 0).sort((a, b) => a - b);
  const fmt = (xs: number[]) => (xs.length ? `min=${xs[0].toFixed(3)} p50=${xs[Math.floor(xs.length / 2)].toFixed(3)} max=${xs[xs.length - 1].toFixed(3)}` : "n/a");
  console.log(`  expected-location scores: ${fmt(exp)}`);
  console.log(`  negatives' best scores:   ${fmt(negMax)}`);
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
    const results: QuestionResult[] = [];
    for (const q of golden.questions) {
      const r = await runQuestion(userId, q, notes, chunksByNote);
      results.push(r);
      const mark = r.rankAt ? `hit@${r.rankAt}` : "MISS";
      console.log(`  ${mark.padEnd(6)} exp=${r.expectedScore?.toFixed(3) ?? "-"} other=${r.bestOtherScore?.toFixed(3) ?? "-"} n=${r.citations.length}  ${q.question}`);
    }
    const negatives: QuestionResult[] = [];
    for (const q of golden.negatives) {
      const r = await runQuestion(userId, q, notes, chunksByNote);
      negatives.push(r);
      console.log(`  neg    best=${r.bestOtherScore?.toFixed(3) ?? "-"} n=${r.citations.length}  ${q.question}`);
    }

    // Probes
    const probes: ProbeResult[] = [];
    if (flag("probes")) {
      const titles = await listNoteTitles(userId);
      for (const p of golden.probes) {
        const r = await runProbe(userId, p, titles);
        probes.push(r);
        console.log(
          `  probe ${r.kind.padEnd(8)} intent=${r.intent.padEnd(8)} router=${r.routerCalled ? "y" : "n"} cites=${r.citations} ` +
            `disclaimer=${r.falseDisclaimer ? "YES" : "no"} ids=${r.citationIdsValid ? "ok" : "BAD"}  ${JSON.stringify(r.message)}` +
            (r.kind === "followup" ? ` -> ${JSON.stringify(r.query)}` : ""),
        );
      }
    }

    // Metrics
    const n = results.length;
    const at = (k: number) => results.filter((r) => r.rankAt !== null && r.rankAt <= k).length;
    const noteAt6 = results.filter((r) => r.noteRankAt !== null).length;
    const allCites = [...results, ...negatives].flatMap((r) => r.citations);
    const validCites = allCites.filter((c) => c.valid).length;
    const answersAllValid = results.filter((r) => r.citations.length > 0 && r.citations.every((c) => c.valid)).length;
    const answered = results.filter((r) => r.citations.length > 0).length;
    const negWithHits = negatives.filter((r) => r.citations.length > 0).length;

    console.log("\n=== RAG eval ===");
    console.log(`RAG_MIN_SCORE              ${process.env.RAG_MIN_SCORE ?? "(default)"}`);
    console.log(`recall@1 (note+location)   ${pct(at(1), n)}`);
    console.log(`recall@5 (note+location)   ${pct(at(5), n)}`);
    console.log(`recall@6 (note+location)   ${pct(at(6), n)}`);
    console.log(`note recall@6              ${pct(noteAt6, n)}`);
    console.log(`citation validity          ${pct(validCites, allCites.length)} of citations; ${pct(answersAllValid, answered)} of answered questions all-valid`);
    console.log(`negatives with citations   ${pct(negWithHits, negatives.length)}`);
    if (probes.length) {
      const fd = probes.filter((p) => p.falseDisclaimer).length;
      console.log(`false-disclaimer rate      ${pct(fd, probes.length)}`);
      console.log(`probe [S#] ids valid       ${pct(probes.filter((p) => p.citationIdsValid).length, probes.length)}`);
      console.log(`chat-model calls           ${chatCalls}`);
    }
    console.log(`embedding requests         ${embedRequests}`);
    console.log(`latency embedQuery         ${stats([...results, ...negatives].map((r) => r.embedMs))}`);
    console.log(`latency embed batch        ${stats(ingestEmbedMs)}`);
    console.log(`latency $vectorSearch      ${stats([...results, ...negatives].map((r) => r.searchMs))}`);
    console.log(`latency retrieveWithTexts  ${stats([...results, ...negatives].map((r) => r.retrieveMs))}`);
    sweep(results, negatives);

    const out = option("out");
    if (out) {
      writeFileSync(out, JSON.stringify({ userId, minScore: process.env.RAG_MIN_SCORE ?? null, results, negatives, probes }, null, 2));
      console.log(`\nresults written to ${out}`);
    }
  } finally {
    // Only what this run created: the throwaway user's chunks and notes, and their ingest artifacts.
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
