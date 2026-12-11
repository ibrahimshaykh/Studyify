import { generateText, wrapLanguageModel, defaultSettingsMiddleware } from "ai";
import {
  getChatModel,
  isAiConfigured,
  isModelId,
  AiNotConfiguredError,
  CEREBRAS_MODEL_IDS,
  type ModelId,
} from "./ai/models";

export type ChatMessage = { role: "user" | "assistant"; content: string };
export type ModelInfo = { id: string; label: string; provider: string; available: boolean };

const MODELS: Array<{ id: ModelId; label: string; provider: string }> = [
  { id: "llama-3.1-8b-instant", label: "Llama 3.1 8B", provider: "groq" },
  { id: "llama-3.3-70b-versatile", label: "Llama 3.3 70B", provider: "groq" },
];

const PROVIDERS = [
  { name: "groq", url: "https://api.groq.com/openai/v1/chat/completions", keyEnv: "GROQ_API_KEY" },
  { name: "cerebras", url: "https://api.cerebras.ai/v1/chat/completions", keyEnv: "CEREBRAS_API_KEY" },
];

const SYSTEM_PROMPT =
  "You are Studify's AI study assistant. You help students understand concepts, " +
  "summarize their notes, and study more effectively. Be clear, accurate, and " +
  "encouraging. Use simple language and concrete examples. Format answers with " +
  "Markdown — short paragraphs, **bold** for key terms, bullet or numbered lists, " +
  "and fenced code blocks for code.";

function keyFor(name: string): string | undefined {
  const p = PROVIDERS.find((x) => x.name === name);
  return p ? process.env[p.keyEnv] : undefined;
}

function activeProviders() {
  return PROVIDERS.filter((p) => Boolean(process.env[p.keyEnv]));
}

function providerModelId(providerName: string, modelId: string): string {
  if (providerName === "cerebras") return CEREBRAS_MODEL_IDS[modelId as ModelId] || modelId;
  return modelId;
}

export function listModels(): ModelInfo[] {
  const ready = isAiConfigured();
  return MODELS.map((m) => ({ ...m, available: ready }));
}

function resolveModel(modelId: string) {
  const model = MODELS.find((m) => m.id === modelId);
  if (!model) throw new Error(MSG_UNKNOWN_MODEL);
  return model;
}

const MSG_BUSY = "The AI is busy right now (rate limit). Please wait a few seconds and try again.";
const MSG_KEY = "The AI API key was rejected. Check GROQ_API_KEY (and CEREBRAS_API_KEY) on the server.";
const MSG_MODEL = "That model isn't available right now. Try a different model from the dropdown.";
const MSG_GENERIC = "The AI request failed. Please try again.";
const MSG_EMPTY = "The model returned an empty response. Try again.";
const MSG_UNKNOWN_MODEL = "Unknown model selected.";

/** Shared status/message → user-facing text mapping. Returns undefined when nothing matches. */
function mapProviderError(status: number | undefined, raw: string): string | undefined {
  if (status === 429 || /quota|rate.?limit/i.test(raw)) return MSG_BUSY;
  if (status === 401 || status === 403 || /invalid api key|unauthorized/i.test(raw)) return MSG_KEY;
  if (status === 404 || /model.*not found|does not exist|decommissioned/i.test(raw)) return MSG_MODEL;
  return undefined;
}

// Legacy (chatStream only — removed in Task 18): falls back to the raw provider message.
function friendlyError(status: number, data: { error?: { message?: string }; message?: string }): string {
  const raw = data?.error?.message || data?.message || "AI request failed.";
  return mapProviderError(status, raw) ?? raw;
}

/** Errors whose message we wrote ourselves and is safe to show as-is. */
class AiUserError extends Error {}

/**
 * Maps any AI error (AI SDK APICallError / RetryError, legacy `{ status }` errors, our own errors)
 * to user-facing text. Never returns raw provider text.
 */
export function toUserMessage(err: unknown): string {
  if (err instanceof AiNotConfiguredError || err instanceof AiUserError) return err.message;
  // AI SDK RetryError wraps the real failure in `lastError`.
  const inner = (err as { lastError?: unknown } | null)?.lastError;
  const e = (inner ?? err) as { statusCode?: number; status?: number; message?: string } | null;
  const status = e?.statusCode ?? e?.status;
  return mapProviderError(status, e?.message ?? "") ?? MSG_GENERIC;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function retryDelayMs(res: Response, attempt: number): number {
  const header = res.headers.get("retry-after");
  if (header) {
    const secs = Number(header);
    if (!Number.isNaN(secs)) return Math.min(secs * 1000 + 250, 20000);
  }
  return Math.min(1000 * 2 ** attempt, 20000);
}

const MAX_RETRIES = 4;
const isRetryable = (status: number) => status === 429 || status === 503;

function isQuotaError(err: { status?: number; message?: string }): boolean {
  if (err?.status === 429 || err?.status === 503) return true;
  return /rate.?limit|quota|busy/i.test(err?.message || "");
}

function toMessages(messages: ChatMessage[], system?: string) {
  return [{ role: "system", content: system || SYSTEM_PROMPT }, ...messages];
}

function authHeaders(name: string) {
  return { "Content-Type": "application/json", Authorization: `Bearer ${keyFor(name)}` };
}

async function streamOnce(
  provider: { name: string; url: string },
  modelId: string,
  messages: ChatMessage[],
  onChunk: (text: string) => void,
  signal: AbortSignal,
  options: { system?: string },
  retry: boolean
): Promise<string> {
  const body = { model: providerModelId(provider.name, modelId), stream: true, messages: toMessages(messages, options.system) };
  const maxRetries = retry ? MAX_RETRIES : 0;

  let res: Response;
  for (let attempt = 0; ; attempt++) {
    res = await fetch(provider.url, { method: "POST", headers: authHeaders(provider.name), body: JSON.stringify(body), signal });
    if (isRetryable(res.status) && attempt < maxRetries) {
      await sleep(retryDelayMs(res, attempt));
      continue;
    }
    break;
  }

  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    const err = new Error(friendlyError(res.status, data)) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  if (!res.body) throw new Error("The model returned an empty response. Try again.");

  let full = "";
  let buffer = "";
  const decoder = new TextDecoder();
  const reader = res.body.getReader();

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith("data:")) continue;
      const payload = trimmed.slice(5).trim();
      if (!payload || payload === "[DONE]") continue;
      try {
        const data = JSON.parse(payload);
        const text = data?.choices?.[0]?.delta?.content || "";
        if (text) {
          full += text;
          onChunk(text);
        }
      } catch {
        // ignore partial/non-JSON frames
      }
    }
  }

  if (!full) throw new Error("The model returned an empty response. Try again.");
  return full;
}

export async function chatStream(
  modelId: string,
  messages: ChatMessage[],
  onChunk: (text: string) => void,
  signal: AbortSignal,
  options: { system?: string } = {}
): Promise<string> {
  resolveModel(modelId);
  const providers = activeProviders();
  if (!providers.length) throw new Error("AI isn't configured — add GROQ_API_KEY (or CEREBRAS_API_KEY) on the server.");

  let full = "";
  const track = (text: string) => {
    full += text;
    onChunk(text);
  };

  let lastErr: Error | undefined;
  for (let i = 0; i < providers.length; i++) {
    const isLast = i === providers.length - 1;
    full = "";
    try {
      return await streamOnce(providers[i], modelId, messages, track, signal, options, isLast);
    } catch (err) {
      if ((err as Error).name === "AbortError") return full;
      lastErr = err as Error;
      if (full || !isQuotaError(err as { status?: number; message?: string }) || isLast) throw err;
    }
  }
  throw lastErr;
}

export type ChatCompleteOptions = {
  system?: string;
  temperature?: number;
  maxTokens?: number;
  responseFormat?: { type: "json_object" };
};

export async function chatComplete(
  modelId: string,
  messages: ChatMessage[],
  options: ChatCompleteOptions = {}
): Promise<string> {
  try {
    if (!isModelId(modelId)) throw new AiUserError(MSG_UNKNOWN_MODEL);
    let model = getChatModel(modelId);
    if (options.responseFormat?.type === "json_object") {
      // No schema → Groq and Cerebras both send `response_format: { type: "json_object" }`.
      model = wrapLanguageModel({
        model,
        middleware: defaultSettingsMiddleware({ settings: { responseFormat: { type: "json" } } }),
      });
    }
    const { text } = await generateText({
      model,
      instructions: options.system || SYSTEM_PROMPT,
      messages,
      temperature: options.temperature,
      maxOutputTokens: options.maxTokens,
    });
    if (!text) throw new AiUserError(MSG_EMPTY);
    return text;
  } catch (err) {
    throw new Error(toUserMessage(err), { cause: err });
  }
}
