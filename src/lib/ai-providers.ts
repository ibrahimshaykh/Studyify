import { generateText, wrapLanguageModel, defaultSettingsMiddleware } from "ai";
import { MODEL_DESCRIPTIONS, MODEL_IDS, MODEL_LABELS } from "./ai/model-ids";
import {
  getChatModel,
  isAiConfigured,
  resolveModelId,
  AiNotConfiguredError,
  AiChainError,
  type ModelId,
} from "./ai/models";
import { promptTokenBound, tokensUsed } from "./usage/tokens";
import { AllowanceExceededError, type TokenMeter, type UsageLease } from "./usage/types";

export type ChatMessage = { role: "user" | "assistant"; content: string };
export type ModelInfo = { id: string; label: string; description?: string; provider: string; available: boolean };

const MODELS: Array<{ id: ModelId; label: string; description: string; provider: string }> = MODEL_IDS.map((id) => ({
  id,
  label: MODEL_LABELS[id],
  description: MODEL_DESCRIPTIONS[id],
  provider: "groq",
}));

const SYSTEM_PROMPT =
  "You are Studify's AI study assistant. You help students understand concepts, " +
  "summarize their notes, and study more effectively. Be clear, accurate, and " +
  "encouraging. Use simple language and concrete examples. Format answers with " +
  "Markdown — short paragraphs, **bold** for key terms, bullet or numbered lists, " +
  "and fenced code blocks for code.";

export function listModels(): ModelInfo[] {
  const ready = isAiConfigured();
  return MODELS.map((m) => ({ ...m, available: ready }));
}

const MSG_BUSY = "The AI is busy right now (rate limit). Please wait a few seconds and try again.";
const MSG_KEY = "The AI API key was rejected. Check the AI provider keys on the server.";
const MSG_MODEL = "That model isn't available right now. Try a different model from the dropdown.";
const MSG_GENERIC = "The AI request failed. Please try again.";
const MSG_BLOCKED = "The AI couldn't answer that request. Try rephrasing it.";
const MSG_EMPTY = "The model returned an empty response. Try again.";
const MSG_UNKNOWN_MODEL = "Unknown model selected.";

/** "about 3 min" / "about 5 hours": server-side relative wording for JSON routes (the client formats real times). */
export function aboutWait(seconds: number): string {
  const minutes = Math.max(1, Math.ceil(seconds / 60));
  if (minutes < 60) return `about ${minutes} min`;
  const hours = Math.max(1, Math.round(seconds / 3600));
  return `about ${hours} ${hours === 1 ? "hour" : "hours"}`;
}

/** "Limit reached for Qwen (fast responses). Try again in about 3 min." (a minute when the reset is unknown). */
function limitMessage(err: AiChainError): string {
  const who = err.modelId ? ` for ${MODEL_LABELS[err.modelId]}` : "";
  const when = err.retryAfterSeconds !== undefined ? `in ${aboutWait(err.retryAfterSeconds)}` : "in a minute";
  return `Limit reached${who}. Try again ${when}.`;
}

/** Shared status/message → user-facing text mapping. Returns undefined when nothing matches. */
function mapProviderError(status: number | undefined, raw: string): string | undefined {
  if (status === 429 || /quota|rate.?limit/i.test(raw)) return MSG_BUSY;
  if (status === 401 || status === 403 || /invalid api key|unauthorized/i.test(raw)) return MSG_KEY;
  if (status === 404 || /model.*not found|does not exist|decommissioned/i.test(raw)) return MSG_MODEL;
  return undefined;
}

/** Errors whose message we wrote ourselves and is safe to show as-is. */
class AiUserError extends Error {}

/**
 * Maps any AI error (AI SDK APICallError / RetryError, legacy `{ status }` errors, our own errors)
 * to user-facing text. Never returns raw provider text.
 */
export function toUserMessage(err: unknown): string {
  if (err instanceof AiNotConfiguredError || err instanceof AiUserError || err instanceof AllowanceExceededError) {
    return err.message;
  }
  if (err instanceof AiChainError) {
    if (err.kind === "rate-limit") return limitMessage(err);
    if (err.kind === "unavailable") return MSG_KEY;
    if (err.kind === "blocked") return MSG_BLOCKED;
    return mapProviderError(err.statusCode, "") ?? MSG_GENERIC;
  }
  // AI SDK RetryError wraps the real failure in `lastError`.
  const inner = (err as { lastError?: unknown } | null)?.lastError;
  const e = (inner ?? err) as { statusCode?: number; status?: number; message?: string } | null;
  const status = e?.statusCode ?? e?.status;
  return mapProviderError(status, e?.message ?? "") ?? MSG_GENERIC;
}

export type ChatCompleteOptions = {
  system?: string;
  temperature?: number;
  maxTokens?: number;
  responseFormat?: { type: "json_object" };
  /**
   * The student's daily allowance: an upper bound (prompt UTF-8 bytes / 3 + maxTokens) is reserved before the
   * call and reconciled to the answering provider's reported tokens after it; released when no provider
   * answered. A refused reservation throws the allowance message (cause: AllowanceExceededError).
   */
  meter?: TokenMeter;
};

/** Output cap (sent and reserved) when the caller sets no maxTokens; never the provider's own default. */
const DEFAULT_OUTPUT_ESTIMATE = 4096;

export async function chatComplete(
  modelId: string,
  messages: ChatMessage[],
  options: ChatCompleteOptions = {}
): Promise<string> {
  try {
    const resolved = resolveModelId(modelId);
    if (!resolved) throw new AiUserError(MSG_UNKNOWN_MODEL);
    let model = getChatModel(resolved);
    if (options.responseFormat?.type === "json_object") {
      // No schema → Groq and Cloudflare send `response_format: { type: "json_object" }`; Gemini a JSON mime type.
      model = wrapLanguageModel({
        model,
        middleware: defaultSettingsMiddleware({ settings: { responseFormat: { type: "json" } } }),
      });
    }
    const instructions = options.system || SYSTEM_PROMPT;
    const promptChars = instructions.length + messages.reduce((n, m) => n + m.content.length, 0);
    // Always a real output cap, so the reservation below is an upper bound for every caller.
    const maxOutputTokens = options.maxTokens ?? DEFAULT_OUTPUT_ESTIMATE;
    let lease: UsageLease | undefined;
    if (options.meter) {
      const reserved = await options.meter.reserve(
        promptTokenBound(instructions, ...messages.map((m) => m.content)) + maxOutputTokens,
      );
      if (!reserved.ok) throw new AllowanceExceededError(reserved.usage);
      lease = reserved.lease;
    }
    let result;
    try {
      result = await generateText({
        model,
        instructions,
        messages,
        temperature: options.temperature,
        maxOutputTokens,
        maxRetries: 1,
      });
    } catch (err) {
      // No provider answered: nothing was used. Anything else reached a provider: the estimate stands.
      if (err instanceof AiChainError || err instanceof AiNotConfiguredError) await lease?.release();
      else await lease?.commit(lease.reserved);
      throw err;
    }
    const { text, usage } = result;
    await lease?.commit(tokensUsed(usage, promptChars + text.length));
    if (!text) throw new AiUserError(MSG_EMPTY);
    return text;
  } catch (err) {
    throw new Error(toUserMessage(err), { cause: err });
  }
}
