import type { UIMessage } from "ai";
import type { ModelId } from "@/lib/ai/model-ids";
import type { Citation } from "@/lib/rag/types";

export type StudyifyMessageMetadata = { model?: ModelId; truncated?: boolean };

export type StudyifyDataParts = {
  citations: Citation[];
  conversation: { conversationId: string; title: string };
};

/** The chat UI message: `data-citations` / `data-conversation` parts, model + truncated metadata. */
export type StudyifyUIMessage = UIMessage<StudyifyMessageMetadata, StudyifyDataParts>;

/** The message's text parts joined together; every other part type is ignored. */
export function textOf(message: StudyifyUIMessage | UIMessage): string {
  let text = "";
  for (const p of message.parts) if (p.type === "text") text += p.text;
  return text;
}
