// POST /api/chat - grounded, streaming chat with persistence (spec 5.9).
import { after as afterResponse, NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import {
  convertToModelMessages,
  createUIMessageStream,
  createUIMessageStreamResponse,
  streamText,
  toUIMessageStream,
  type LanguageModel,
  type ToolSet,
} from "ai";
import { connectDB } from "@/lib/db";
import { chatRatelimit } from "@/lib/rate-limit";
import { allowanceReachedResponse, rateLimitedResponse } from "@/lib/rate-limited";
import { chatRequestSchema, type ChatRequest } from "@/lib/validators/chat.schema";
import { AiChainError, AiNotConfiguredError, getChatModel } from "@/lib/ai/models";
import { DEFAULT_MODEL_ID, MODEL_LABELS } from "@/lib/ai/model-ids";
import { toUserMessage } from "@/lib/ai-providers";
import { routeQuery } from "@/lib/rag/router";
import { listNoteTitles, retrieveWithTexts, RetrievalUnavailableError } from "@/lib/rag/retrieve";
import { buildContextMessage } from "@/lib/rag/context";
import { topK } from "@/lib/rag/budgets";
import { buildInstructions } from "@/lib/rag/prompts";
import type { Citation } from "@/lib/rag/types";
import {
  ConversationNotFoundError,
  getOrCreateConversation,
  lastCitations,
  loadHistory,
  revalidateCitations,
  saveAssistantMessage,
  saveUserMessage,
  setConversationNoteIds,
} from "@/lib/chat/persistence";
import { textOf, type RateLimitData, type StudyifyUIMessage } from "@/lib/chat/ui-message";
import { trimHistory } from "@/lib/chat/history";
import { getUsage, reserveUsage, studentTimeZone, usageMeter } from "@/lib/usage/usage";
import { promptTokenBound, tokensUsed } from "@/lib/usage/tokens";
import { isExhausted, type ModelUsage } from "@/lib/usage/types";

export const maxDuration = 60;

const HISTORY_LIMIT = 20;
const NOTE_TITLES_LIMIT = 50;
const TEMPERATURE = 0.3;
const MAX_OUTPUT_TOKENS = 2000; // headroom so GPT-OSS reasoning tokens never truncate the answer

function errorJson(code: string, message: string, status: number) {
  return NextResponse.json({ error: { code, message } }, { status });
}

/** Stream error text when the chosen model's limit is reached; the client shows the reset time itself. */
const LIMIT_REACHED_TEXT = "Limit reached.";

/** User-safe stream error text; the raw error is only logged. */
function streamErrorText(err: unknown): string {
  console.error("[chat] stream error", err);
  return toUserMessage(err);
}

/** The `data-rate-limit` payload when every provider for the chosen model hit its limit, else null. */
function modelLimitOf(err: unknown): RateLimitData | null {
  const inner = (err as { lastError?: unknown } | null)?.lastError;
  const chain = err instanceof AiChainError ? err : inner instanceof AiChainError ? inner : null;
  if (!chain || chain.kind !== "rate-limit" || !chain.modelId) return null;
  return {
    scope: "model",
    modelId: chain.modelId,
    modelLabel: MODEL_LABELS[chain.modelId],
    ...(chain.resetAt ? { retryAfterSeconds: chain.retryAfterSeconds, resetAt: chain.resetAt } : {}),
  };
}

/** Seconds until `resetAt` (never negative). */
const secondsUntil = (resetAt: string) => Math.max(0, Math.ceil((Date.parse(resetAt) - Date.now()) / 1000));

export async function POST(request: Request) {
  const { userId } = await auth();
  if (!userId) return errorJson("UNAUTHORIZED", "Unauthorized", 401);

  const { success, reset } = await chatRatelimit.limit(userId);
  if (!success) return rateLimitedResponse("You've sent a lot of messages.", reset);

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return errorJson("INVALID_JSON", "Request body must be valid JSON.", 400);
  }
  const parsed = chatRequestSchema.safeParse(raw);
  if (!parsed.success) return errorJson("INVALID_BODY", "Invalid chat request.", 400);
  const body = parsed.data as ChatRequest;

  let model: LanguageModel;
  try {
    model = getChatModel(body.model);
  } catch (err) {
    if (err instanceof AiNotConfiguredError) return errorJson("AI_NOT_CONFIGURED", err.message, 503);
    throw err;
  }

  await connectDB();

  // Daily token allowance: checked before any provider call (the router's included), and every provider
  // call reserves an upper bound of its tokens first. Usage and allowance come only from the server; the
  // day comes from the student's server-stored zone (a requested zone only goes through its 7-day rule).
  const timeZone = await studentTimeZone(userId, body.timeZone);
  const usage = await getUsage(userId, timeZone);
  const selected = usage.find((u) => u.modelId === body.model);
  if (!selected) return errorJson("USAGE_UNAVAILABLE", "Your daily AI allowance couldn't be checked. Try again shortly.", 503);
  if (isExhausted(selected)) {
    return allowanceReachedResponse(selected, usage.find((u) => u.modelId !== body.model));
  }
  const owner = userId; // narrowed const: closures lose the null-check on `userId`

  const userText = textOf(body.message);
  let conversation;
  try {
    conversation = await getOrCreateConversation(userId, body.conversationId, userText);
  } catch (err) {
    if (err instanceof ConversationNotFoundError) return errorJson("NOT_FOUND", "Conversation not found.", 404);
    throw err;
  }
  const conversationId = String(conversation._id);
  const title = conversation.title;

  if (body.noteIds) await setConversationNoteIds(conversationId, userId, body.noteIds);

  // History is loaded before the new message is saved, so it never contains it.
  const stored = await loadHistory(conversationId, userId, HISTORY_LIMIT);
  // A retry (client regenerate) resends the last user message: when the newest stored row is that same
  // user text, reuse it instead of saving a duplicate, and keep it out of the history sent to the model.
  const newest = stored.at(-1);
  const isRetry = newest?.role === "user" && textOf(newest) === userText;
  const history = isRetry ? stored.slice(0, -1) : stored;
  if (!isRetry) await saveUserMessage({ conversationId, userId, message: body.message });

  // The router's tokens count against the fast model, whichever model answers (reserved before its call).
  let routerUsage: ModelUsage | null = null;
  const fastMeter = usageMeter(owner, DEFAULT_MODEL_ID, timeZone, (after) => {
    routerUsage = after;
  });
  const { intent, query } = await routeQuery(
    {
      message: userText,
      history: history
        .filter((m) => m.role === "user" || m.role === "assistant")
        .map((m) => ({ role: m.role as "user" | "assistant", text: textOf(m) })),
    },
    { meter: fastMeter },
  );

  const noteIds = body.noteIds ?? (conversation.noteIds ?? []).map(String);

  async function runRetrieval() {
    let citations: Citation[] = [];
    let texts = new Map<string, string>();
    let retrievalUnavailable = false;
    let searchLimit: RateLimitData | null = null;
    if (intent !== "chitchat") {
      try {
        ({ citations, texts } = await retrieveWithTexts({ userId: owner, query, noteIds, k: topK() }));
      } catch (err) {
        if (!(err instanceof RetrievalUnavailableError)) throw err;
        console.warn("[chat] retrieval unavailable", err);
        retrievalUnavailable = true;
        if (err.resetAt) searchLimit = { scope: "search", retryAfterSeconds: secondsUntil(err.resetAt), resetAt: err.resetAt };
      }
      if (intent === "followup" && citations.length === 0) {
        // Reused citations are re-checked (deleted / out-of-scope notes dropped, survivors renumbered).
        // Chunk texts can't be re-loaded here, so the stored snippets stand in for them.
        citations = await revalidateCitations(owner, await lastCitations(conversationId, owner), noteIds);
        texts = new Map(citations.map((c) => [c.id, c.snippet]));
      }
    }
    return { citations, texts, retrievalUnavailable, searchLimit };
  }

  // The note-title lookup is independent of retrieval, so the two run concurrently.
  const [{ citations, texts, retrievalUnavailable, searchLimit }, noteTitles] = await Promise.all([
    runRetrieval(),
    listNoteTitles(userId, NOTE_TITLES_LIMIT),
  ]);

  const instructions = buildInstructions({
    intent,
    hasHits: citations.length > 0,
    noteTitles,
    // Reused follow-up citations still ground the answer, so only flag search as down when nothing grounds it.
    retrievalUnavailable: retrievalUnavailable && citations.length === 0,
  });

  // Note text goes in a user-role context message right before the question, never in the instructions.
  const context = buildContextMessage(citations, texts);
  const contextMessage: StudyifyUIMessage[] = context
    ? [{ id: "context", role: "user", parts: [{ type: "text", text: context }] }]
    : [];
  // Only the model's copy is budgeted (env-tunable, oldest dropped first); stored history is unchanged.
  const messages = await convertToModelMessages<StudyifyUIMessage>([
    ...trimHistory(history),
    ...contextMessage,
    body.message as StudyifyUIMessage,
  ]);

  // Reserve an upper bound for the reply (prompt UTF-8 bytes / 3 + the output cap) before the model call; parallel
  // requests that don't fit are refused here. The lease is settled once: reconciled to the reported tokens
  // (onEnd), to a chars / 4 estimate (onAbort), or released when the call failed before any output.
  const promptJson = JSON.stringify(messages);
  const promptChars = instructions.length + promptJson.length; // for the chars / 4 estimate of an aborted reply
  const reservation = await reserveUsage(
    owner,
    body.model,
    promptTokenBound(instructions, promptJson) + MAX_OUTPUT_TOKENS,
    timeZone,
  );
  if (!reservation.ok) {
    const other = (await getUsage(owner, timeZone)).find((u) => u.modelId !== body.model);
    return allowanceReachedResponse(reservation.usage, other);
  }
  const { lease } = reservation;

  // Stop (or leaving the page) disconnects the client. On Vercel that aborts request.signal, and so the model
  // call, only with request cancellation on (vercel.json `supportsCancellation`), and the invocation may then
  // be terminated: the partial-reply save and the usage reconcile are kept alive with after() until they finish.
  let settle: () => void = () => {};
  const persisted = new Promise<void>((resolve) => (settle = resolve));
  const pending = new Set<Promise<unknown>>();
  const track = <T,>(work: Promise<T>): Promise<T> => {
    pending.add(work);
    return work;
  };
  afterResponse(async () => {
    await persisted;
    await Promise.allSettled([...pending]);
  });

  let streamFailed = false;
  let outputChars = 0;

  const stream = createUIMessageStream<StudyifyUIMessage>({
    onError: streamErrorText,
    execute: ({ writer }) => {
      writer.write({ type: "start", messageMetadata: { model: body.model } });
      writer.write({ type: "data-conversation", data: { conversationId, title } });
      writer.write({ type: "data-citations", data: citations });
      // Not transient: it stays on this answer, which the client marks as not using the notes.
      if (searchLimit) writer.write({ type: "data-rate-limit", data: searchLimit });
      // Only when the router ran for another model than the fast one; otherwise the reply's part covers it.
      const routed = routerUsage as ModelUsage | null;
      if (routed && body.model !== DEFAULT_MODEL_ID) writer.write({ type: "data-usage", data: routed, transient: true });

      const result = streamText({
        model,
        instructions,
        messages,
        temperature: TEMPERATURE,
        maxOutputTokens: MAX_OUTPUT_TOKENS,
        abortSignal: request.signal,
        onError: async ({ error }) => {
          streamFailed = true;
          console.error("[chat] model error", error);
          // Failed before any output: no provider produced anything, so the whole reservation goes back.
          // (After output began, onEnd still runs and reconciles.)
          if (outputChars === 0) await track(lease.release());
        },
        onChunk: ({ chunk }) => {
          if (chunk.type === "text-delta" || chunk.type === "reasoning-delta") outputChars += chunk.text.length;
        },
        // A reply that crosses the allowance still finishes; it is reconciled here and the next request is blocked.
        // The tokens come from the result's own usage (the provider that answered), never from the chain's config.
        onEnd: async ({ usage: replyUsage }) => {
          const settled = await track(lease.commit(tokensUsed(replyUsage, promptChars + outputChars)));
          if (settled) writer.write({ type: "data-usage", data: settled, transient: true });
        },
        onAbort: async () => {
          await track(lease.commit(tokensUsed(undefined, promptChars + outputChars)));
        },
      });
      // Drain the model stream even if the client disconnects, so onEnd still runs and persists.
      void result.consumeStream({ onError: () => {} });

      writer.merge(
        toUIMessageStream<ToolSet, StudyifyUIMessage>({
          stream: result.stream,
          sendStart: false,
          onError: (err) => {
            const limit = modelLimitOf(err);
            if (!limit) return streamErrorText(err);
            // Written before the error part (the merge enqueues that after this returns). Only safe fields
            // are logged; the provider errors inside the chain error are not.
            console.warn("[chat] model limit reached", { modelId: body.model, resetAt: limit.resetAt });
            writer.write({ type: "data-rate-limit", data: limit, transient: true });
            return LIMIT_REACHED_TEXT;
          },
        }),
      );
    },
    onEnd: async ({ responseMessage, isAborted, isCancelled, outcome }) => {
      try {
        // Nothing generated (e.g. the provider failed before the first token): store no assistant row.
        if (!textOf(responseMessage).trim()) return;
        const truncated = isAborted || isCancelled === true || outcome.status === "failed" || streamFailed;
        await saveAssistantMessage({ conversationId, userId, message: responseMessage, citations, model: body.model, truncated });
      } catch (err) {
        console.error("[chat] failed to save the assistant message", err);
      } finally {
        settle();
      }
    },
  });

  return createUIMessageStreamResponse({ stream });
}
