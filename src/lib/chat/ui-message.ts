import type { UIMessage } from "ai";
import type { ModelId } from "@/lib/ai/model-ids";
import type { Citation } from "@/lib/rag/types";
import type { ModelUsage } from "@/lib/usage/types";

export type StudyifyMessageMetadata = { model?: ModelId; truncated?: boolean };

/**
 * A limit was reached. "model": every provider for the chosen model is limited (no answer; transient
 * part). "search": note search is paused by the embedding limit (the answer still streams; attached to
 * it). Timing fields are present when the reset is known.
 */
export type RateLimitData =
  | { scope: "model"; modelId: ModelId; modelLabel: string; retryAfterSeconds?: number; resetAt?: string }
  | { scope: "search"; retryAfterSeconds?: number; resetAt?: string };

export type StudyifyDataParts = {
  citations: Citation[];
  conversation: { conversationId: string; title: string };
  "rate-limit": RateLimitData;
  /** A model's daily allowance after this reply (transient: it updates the meter only). */
  usage: ModelUsage;
};

/** The chat UI message: `data-citations` / `data-conversation` parts, model + truncated metadata. */
export type StudyifyUIMessage = UIMessage<StudyifyMessageMetadata, StudyifyDataParts>;

/** The message's text parts joined together; every other part type is ignored. */
export function textOf(message: StudyifyUIMessage | UIMessage): string {
  let text = "";
  for (const p of message.parts) if (p.type === "text") text += p.text;
  return text;
}
