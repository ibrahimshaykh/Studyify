import { textOf, type StudyifyUIMessage } from "./ui-message";

/** About 8k tokens of history text (spec 5.9). */
export const HISTORY_MAX_CHARS = 32000;

/** Keeps the last `maxChars` characters of the message's text, merged into one text part after its other parts. */
function keepTail(message: StudyifyUIMessage, maxChars: number): StudyifyUIMessage {
  const tail = textOf(message).slice(-maxChars);
  return {
    ...message,
    parts: [...message.parts.filter((p) => p.type !== "text"), { type: "text", text: tail }],
  };
}

/**
 * Fits history into a character budget for the model: drops the oldest messages first and never
 * leaves a leading assistant message (so user/assistant pairs stay together). When even the newest
 * message alone is over budget, it is kept, truncated from its start. Pure; the input is not mutated.
 */
export function trimHistory(messages: StudyifyUIMessage[], maxChars = HISTORY_MAX_CHARS): StudyifyUIMessage[] {
  if (messages.length === 0) return [];

  let start = messages.length;
  let total = 0;
  while (start > 0) {
    const size = textOf(messages[start - 1]).length;
    if (total + size > maxChars) break;
    total += size;
    start--;
  }

  let kept: StudyifyUIMessage[] =
    start === messages.length ? [keepTail(messages[messages.length - 1], maxChars)] : messages.slice(start);

  while (kept.length > 0 && kept[0].role === "assistant") kept = kept.slice(1);
  return kept;
}
