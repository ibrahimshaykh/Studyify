import { generateText, Output } from "ai";
import { z } from "zod";
import { getChatModel, ROUTER_MODEL_ID } from "@/lib/ai/models";
import { tokensUsed } from "@/lib/usage/tokens";

export type Intent = "chitchat" | "followup" | "search";
export type HistoryTurn = { role: "user" | "assistant"; text: string };
export type RouterInput = { message: string; history: HistoryTurn[] };

const classifierSchema = z.object({
  intent: z.enum(["chitchat", "followup", "search"]),
  standaloneQuery: z.string(),
});
export type Classification = z.infer<typeof classifierSchema>;

const MAX_HISTORY_TURNS = 6;
const MAX_TURN_CHARS = 500;
const SHORT_MESSAGE_WORDS = 8;
// A classifier "chitchat" verdict is only trusted for messages this short.
const MAX_CHITCHAT_WORDS = 3;
const DEFAULT_TIMEOUT_MS = 2000;

// Greeting / thanks / acknowledgement phrases (regex source, matched on normalised text).
// Urdu-script entries are literal UTF-8 (the file must stay valid UTF-8).
const CHITCHAT_PATTERNS = [
  "hi", "hello", "hey", "yo", "thanks", "thank you", "thx", "ok", "okay", "cool", "great", "nice", "bye",
  "good (?:morning|afternoon|evening|night)", "how are you",
  "salam", "salaam", "aoa", "(?:wa ?)?(?:assalam|assalamu|asalam)(?: ?(?:o|u|e))? ?(?:alaikum|alaykum|alikum|aleikum)",
  "(?:wa ?)?(?:alaikum|alaykum) ?(?:assalam|salam)",
  "shukriya", "shukria", "shukriyah", "jazakallah", "jazak allah", "theek hai", "thik hai", "theek", "acha", "achha", "accha",
  "السلام علیکم", "وعلیکم السلام",
  "شکریہ", "ٹھیک ہے",
];
const CHITCHAT_RE = new RegExp(`^(?:${CHITCHAT_PATTERNS.join("|")})(?: (?:${CHITCHAT_PATTERNS.join("|")}))*$`, "u");

const CUE_RE =
  /\b(?:that|it|this|those|these|simpler|simply|more|again|example|elaborate|explain|why|how so|continue|is ko|isay|aur)\b/i;

function normalise(s: string): string {
  return s.toLowerCase().replace(/[^\p{L}\p{N}\p{M}\s]/gu, " ").replace(/\s+/g, " ").trim();
}

function isHeuristicChitchat(message: string): boolean {
  const n = normalise(message);
  return n.length > 0 && CHITCHAT_RE.test(n);
}

function needsClassifier(message: string, history: HistoryTurn[]): boolean {
  if (history.length === 0) return false;
  const words = message.trim().split(/\s+/).filter(Boolean).length;
  return words <= SHORT_MESSAGE_WORDS || CUE_RE.test(message);
}

const CLASSIFIER_INSTRUCTIONS = [
  "You route a study-assistant user's newest message. Classify it as exactly one intent:",
  '- "chitchat": greetings, thanks, acknowledgements, or meta questions about the assistant, with no study content.',
  '- "followup": depends on the earlier conversation (e.g. "explain that simpler", "give an example").',
  '- "search": a self-contained question or request about study material.',
  "Always set standaloneQuery to a self-contained search query about the topic the message refers to.",
  "For follow-ups, rewrite the message using the conversation so it makes sense on its own, in the user's language.",
].join("\n");

/** Receives the tokens a router call used (the student's fast-model allowance pays for it). */
export type UsageCallback = (tokens: number) => void | Promise<void>;

/** Classify with the router model. Throws on failure; honours `signal`. */
export async function classifyWithModel(
  input: RouterInput,
  signal?: AbortSignal,
  onUsage?: UsageCallback,
): Promise<Classification> {
  const turns = input.history
    .slice(-MAX_HISTORY_TURNS)
    .map((t) => `${t.role === "user" ? "User" : "Assistant"}: ${t.text.slice(0, MAX_TURN_CHARS)}`)
    .join("\n");
  const prompt = `Conversation so far:\n${turns || "(none)"}\n\nNew message:\n${input.message}`;
  const { output, usage, text } = await generateText({
    model: getChatModel(ROUTER_MODEL_ID),
    instructions: CLASSIFIER_INSTRUCTIONS,
    prompt,
    output: Output.object({ schema: classifierSchema }),
    temperature: 0,
    abortSignal: signal,
  });
  await onUsage?.(tokensUsed(usage, CLASSIFIER_INSTRUCTIONS.length + prompt.length + text.length));
  return output;
}

/** Decide whether to skip retrieval (chitchat), and rewrite follow-ups into standalone search queries. */
export async function routeQuery(
  input: RouterInput,
  deps: { classify?: typeof classifyWithModel; timeoutMs?: number; onUsage?: UsageCallback } = {},
): Promise<{ intent: Intent; query: string }> {
  const { message, history } = input;
  if (isHeuristicChitchat(message)) return { intent: "chitchat", query: message };
  if (!needsClassifier(message, history)) return { intent: "search", query: message };

  const classify = deps.classify ?? classifyWithModel;
  const signal = AbortSignal.timeout(deps.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  try {
    const raw = await Promise.race([
      classify(input, signal, deps.onUsage),
      new Promise<never>((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true })),
    ]);
    const parsed = classifierSchema.safeParse(raw);
    if (!parsed.success) return { intent: "search", query: message };
    const { intent, standaloneQuery } = parsed.data;
    if (intent === "chitchat") {
      // Longer messages usually carry study content ("thanks, now explain mitosis"): search them.
      const words = message.trim().split(/\s+/).filter(Boolean).length;
      return words > MAX_CHITCHAT_WORDS ? { intent: "search", query: message } : { intent, query: message };
    }
    return { intent, query: standaloneQuery.trim() || message };
  } catch {
    return { intent: "search", query: message };
  }
}
