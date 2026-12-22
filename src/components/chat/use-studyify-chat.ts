"use client";

import { useEffect, useEffectEvent, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import { MODEL_LABELS, type ModelId } from "@/lib/ai/model-ids";
import type { ModelUsage } from "@/lib/usage/types";
import type { StudyifyDataParts, StudyifyUIMessage } from "@/lib/chat/ui-message";
import { limitFromErrorBody, type LimitInfo } from "./limit-notice";
import { browserTimeZone } from "./usage-meter";

/** Per-request options, passed as the `body` of `sendMessage` / `regenerate`. */
export type ChatRequestOptions = { conversationId?: string; noteIds?: string[]; model: ModelId; timeZone?: string };

/** Exactly what POST /api/chat accepts (its schema is strict: no metadata, no part state, no chat id). */
export type ChatRequestPayload = {
  conversationId?: string;
  message: { id: string; role: "user"; parts: { type: "text"; text: string }[] };
  noteIds?: string[];
  model: ModelId;
  /** The browser's IANA zone: the daily allowance resets at the student's local midnight. */
  timeZone?: string;
};

/** Builds the request from the newest (user) message, keeping only the fields the API accepts. */
export function buildChatRequestBody(messages: StudyifyUIMessage[], body: object | undefined): ChatRequestPayload {
  const last = messages.at(-1);
  if (!last || last.role !== "user") throw new Error("There is no message to send.");
  const options = (body ?? {}) as Partial<ChatRequestOptions>;
  const parts: { type: "text"; text: string }[] = [];
  for (const p of last.parts) if (p.type === "text") parts.push({ type: "text", text: p.text });
  return {
    ...(options.conversationId ? { conversationId: options.conversationId } : {}),
    message: { id: last.id, role: "user", parts },
    // Always the exact selection: [] ("All notes") tells the route to clear the conversation's scope.
    ...(options.noteIds ? { noteIds: options.noteIds } : {}),
    model: options.model as ModelId,
    ...(typeof options.timeZone === "string" ? { timeZone: options.timeZone } : {}),
  };
}

const transport = new DefaultChatTransport<StudyifyUIMessage>({
  api: "/api/chat",
  prepareSendMessagesRequest: ({ messages, body }) => ({ body: buildChatRequestBody(messages, body) }),
});

const GENERIC_ERROR = "Something went wrong. Please try again.";
const OFFLINE_ERROR = "Couldn't reach Studyify. Check your connection and try again.";

/**
 * User-facing text for a chat error. Failed requests carry the API's JSON `{ error: { message } }` body;
 * stream error parts are already user-safe text. Anything else (HTML error pages, odd bodies) is generic.
 */
export function chatErrorMessage(error: Error): string {
  const raw = error.message ?? "";
  try {
    const parsed = JSON.parse(raw) as { error?: { message?: unknown }; message?: unknown } | null;
    const message = parsed?.error?.message ?? parsed?.message;
    if (typeof message === "string" && message) return message;
  } catch {
    // not JSON: a stream error part or a network error
  }
  if (error instanceof TypeError) return OFFLINE_ERROR;
  if ("statusCode" in error || !raw || raw.length > 300 || raw.includes("<")) return GENERIC_ERROR;
  return raw;
}

/** The app limit in a failed request's JSON body (the transport puts the body in the message), else null. */
function limitOfError(error: Error): LimitInfo | null {
  try {
    return limitFromErrorBody(JSON.parse(error.message));
  } catch {
    return null;
  }
}

type LoadResult =
  | { ok: true; messages: StudyifyUIMessage[]; noteIds: string[]; lastModel?: string }
  | { ok: false; message: string };

async function fetchConversation(id: string, signal: AbortSignal): Promise<LoadResult> {
  let res: Response;
  try {
    res = await fetch(`/api/chat/conversations/${encodeURIComponent(id)}`, { signal });
  } catch (err) {
    if (signal.aborted) throw err;
    return { ok: false, message: OFFLINE_ERROR };
  }
  if (!res.ok) {
    return { ok: false, message: res.status === 404 ? "That conversation no longer exists." : "Couldn't load that conversation." };
  }
  const body = (await res.json()) as {
    conversation?: { noteIds?: unknown[]; lastModel?: string | null };
    messages?: StudyifyUIMessage[];
  };
  return {
    ok: true,
    messages: body.messages ?? [],
    noteIds: (body.conversation?.noteIds ?? []).map(String),
    lastModel: body.conversation?.lastModel ?? undefined,
  };
}

type Session = {
  /** useChat's id: a fresh Chat per opened conversation / new chat. Not the conversation id, which a new
   * chat only learns mid-stream (re-keying then would abort the reply). */
  key: string;
  conversationId: string | null;
  seed: StudyifyUIMessage[];
  loadingId: string | null;
  loadError: string | null;
};

let sessionSeq = 0;
const nextKey = () => `chat-${++sessionSeq}`;
const NO_MESSAGES: StudyifyUIMessage[] = [];

export type UseStudyifyChatOptions = {
  /** Conversation to open first (the `?c=` param); null starts a new chat. */
  conversationId: string | null;
  /** Messages already known for it; when empty, they are fetched. */
  initialMessages?: StudyifyUIMessage[];
  model: ModelId;
  /** Note scope sent with every request, exactly as selected ([] = all notes, clears a saved scope). */
  noteIds: string[];
  /** A reply named its conversation (new chats learn their id here). */
  onConversation?: (conversation: StudyifyDataParts["conversation"]) => void;
  /** An opened conversation's saved scope and model. */
  onLoaded?: (saved: { noteIds: string[]; lastModel?: string }) => void;
  /** A model's daily usage changed (a reply's data-usage part, or an allowance-reached error). */
  onUsage?: (usage: ModelUsage) => void;
};

/** `useChat` wired to /api/chat: strict request bodies, conversation adoption via `?c=`, switching, retry. */
export function useStudyifyChat({
  conversationId: initialId,
  initialMessages = NO_MESSAGES,
  model,
  noteIds,
  onConversation,
  onLoaded,
  onUsage,
}: UseStudyifyChatOptions) {
  const router = useRouter();
  const pathname = usePathname();
  const [session, setSession] = useState<Session>(() => ({
    key: initialId ? `open-${initialId}` : "new",
    conversationId: initialId,
    seed: initialMessages,
    loadingId: initialId && initialMessages.length === 0 ? initialId : null,
    loadError: null,
  }));
  // The chosen model's limit, from the reply's data-rate-limit part (search limits stay on the answer).
  const [modelLimit, setModelLimit] = useState<LimitInfo | null>(null);

  const chat = useChat<StudyifyUIMessage>({
    id: session.key,
    messages: session.seed,
    transport,
    onError: (error) => {
      // The server's own numbers for the used-up model, so the meter shows it full.
      const limit = limitOfError(error);
      if (limit?.scope !== "allowance" || !limit.modelId || limit.used === undefined) return;
      if (limit.allowance === undefined || !limit.resetAt) return;
      onUsage?.({
        modelId: limit.modelId,
        label: limit.modelLabel ?? MODEL_LABELS[limit.modelId],
        used: limit.used,
        allowance: limit.allowance,
        resetAt: limit.resetAt,
      });
    },
    onData: (part) => {
      if (part.type === "data-usage") {
        onUsage?.(part.data);
        return;
      }
      if (part.type === "data-rate-limit") {
        const { data } = part;
        if (data.scope === "model") {
          setModelLimit({
            scope: "model",
            modelId: data.modelId,
            modelLabel: data.modelLabel,
            ...(data.resetAt ? { resetAt: data.resetAt } : {}),
          });
        }
        return;
      }
      if (part.type !== "data-conversation") return;
      const id = part.data.conversationId;
      if (id !== session.conversationId) {
        setSession((s) => ({ ...s, conversationId: id }));
        router.replace(`?c=${encodeURIComponent(id)}`, { scroll: false });
      }
      onConversation?.(part.data);
    },
  });

  const finishLoad = useEffectEvent((id: string, result: LoadResult) => {
    if (result.ok) {
      setSession({ key: nextKey(), conversationId: id, seed: result.messages, loadingId: null, loadError: null });
      onLoaded?.({ noteIds: result.noteIds, lastModel: result.lastModel });
    } else {
      setSession({ key: nextKey(), conversationId: null, seed: [], loadingId: null, loadError: result.message });
      router.replace(pathname, { scroll: false });
    }
  });

  useEffect(() => {
    const id = session.loadingId;
    if (!id) return;
    const controller = new AbortController();
    fetchConversation(id, controller.signal).then(
      (result) => finishLoad(id, result),
      () => {}, // aborted: another conversation was opened
    );
    return () => controller.abort();
  }, [session.loadingId]);

  function requestOptions(): ChatRequestOptions {
    const timeZone = browserTimeZone();
    return {
      ...(session.conversationId ? { conversationId: session.conversationId } : {}),
      noteIds,
      model,
      ...(timeZone ? { timeZone } : {}),
    };
  }

  async function send(text: string) {
    if (session.loadError) setSession((s) => ({ ...s, loadError: null }));
    setModelLimit(null);
    await chat.sendMessage({ text }, { body: requestOptions() });
  }

  /** Resends the last user message (the server reuses it rather than storing it twice). */
  async function retry() {
    if (!chat.messages.some((m) => m.role === "user")) return;
    setModelLimit(null);
    await chat.regenerate({ body: requestOptions() });
  }

  /** Stops any reply in progress, then loads `id`. */
  async function openConversation(id: string) {
    await chat.stop();
    setModelLimit(null);
    setSession((s) => ({ ...s, loadingId: id, loadError: null }));
    router.replace(`?c=${encodeURIComponent(id)}`, { scroll: false });
  }

  async function newChat() {
    await chat.stop();
    setModelLimit(null);
    setSession({ key: nextKey(), conversationId: null, seed: [], loadingId: null, loadError: null });
    router.replace(pathname, { scroll: false });
  }

  const busy = chat.status === "submitted" || chat.status === "streaming";
  const failed = chat.status === "error" && chat.error ? chat.error : null;
  return {
    /** The open conversation (or the one being loaded); null for a new chat that has not been saved yet. */
    conversationId: session.loadingId ?? session.conversationId,
    messages: chat.messages,
    status: chat.status,
    busy,
    loading: session.loadingId !== null,
    errorText: failed ? chatErrorMessage(failed) : null,
    /** The limit behind the current error (model or app limit), else null. */
    limit: failed ? (modelLimit ?? limitOfError(failed)) : null,
    loadError: session.loadError,
    send,
    retry,
    stop: chat.stop,
    openConversation,
    newChat,
  };
}
