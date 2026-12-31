"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import type { Citation } from "@/lib/rag/types";
import { SourceViewerProvider } from "@/components/chat/source-viewer-context";
import { ChatInput } from "@/components/chat/chat-input";
import { ChatThread } from "@/components/chat/chat-thread";
import { ConversationSidebar, type ConversationSummary } from "@/components/chat/conversation-sidebar";
import {
  MAX_SCOPE_NOTES,
  NoteScopePicker,
  type ScopeNote,
  type ScopeNotesStatus,
} from "@/components/chat/note-scope-picker";
import { useStudyifyChat } from "@/components/chat/use-studyify-chat";
import { LimitNotice } from "@/components/chat/limit-notice";
import { UsageMeter, useChatUsage } from "@/components/chat/usage-meter";
import { isExhausted } from "@/lib/usage/types";
import { DEFAULT_MODEL_ID, MODEL_DESCRIPTIONS, MODEL_IDS, MODEL_LABELS, isModelId, resolveModelId, type ModelId } from "@/lib/ai/model-ids";
import { readCache, writeCache } from "@/lib/client-cache";

type ModelInfo = { id: string; label: string; description?: string; provider: string; available: boolean };

const CONVERSATIONS_KEY = "api:/api/chat/conversations";
const MODELS_KEY = "api:/api/chat/models";
const OBJECT_ID = /^[0-9a-f]{24}$/i;
const NOTES_PAGE_SIZE = 50;
const NOTES_MAX_PAGES = 4;

// pdfjs-dist is large and browser-only: loaded the first time a PDF citation is opened.
const SourcePanel = dynamic(() => import("@/components/chat/source-panel"), { ssr: false });

/** The citation shown in the source panel, the chip that opened it, and the conversation it belongs to. */
type OpenSource = { citation: Citation; trigger: HTMLElement; conversationId: string | null };

/**
 * Ready notes for the scope picker's names and choices (first few pages of the notes list).
 * Never used to filter the selection. Rejects when the list can't be loaded.
 */
async function fetchReadyNotes(): Promise<ScopeNote[]> {
  const ready: ScopeNote[] = [];
  for (let page = 1; page <= NOTES_MAX_PAGES; page++) {
    const res = await fetch(`/api/notes?page=${page}&limit=${NOTES_PAGE_SIZE}`);
    if (!res.ok) throw new Error(`notes list failed (${res.status})`);
    const body = (await res.json()) as { notes?: { _id: string; title: string; status: string }[]; hasMore?: boolean };
    for (const n of body.notes ?? []) if (n.status === "ready") ready.push({ id: n._id, title: n.title });
    if (!body.hasMore) break;
  }
  return ready;
}

function ChatView() {
  const urlId = useSearchParams().get("c");
  // Conversations + models seed from the session cache so revisits paint instantly, then refresh.
  const [conversations, setConversationsState] = useState<ConversationSummary[]>(() => readCache(CONVERSATIONS_KEY) ?? []);
  const [loaded, setLoaded] = useState(() => readCache(CONVERSATIONS_KEY) !== undefined);
  const [models, setModels] = useState<ModelInfo[]>(() => readCache(MODELS_KEY) ?? []);
  const [model, setModel] = useState<ModelId>(DEFAULT_MODEL_ID);
  const [scopeNotes, setScopeNotes] = useState<{ status: ScopeNotesStatus; notes: ScopeNote[] }>({
    status: "loading",
    notes: [],
  });
  // The selected scope is the source of truth: sent exactly as chosen, never filtered by the notes list.
  const [noteIds, setNoteIds] = useState<string[]>([]);
  // Phone layout: the conversation list lives in an overlay drawer.
  const [listOpen, setListOpen] = useState(false);
  const [source, setSource] = useState<OpenSource | null>(null);

  const setConversations = useCallback((next: (prev: ConversationSummary[]) => ConversationSummary[]) => {
    setConversationsState((prev) => writeCache(CONVERSATIONS_KEY, next(prev)));
  }, []);

  const usage = useChatUsage();

  const chat = useStudyifyChat({
    conversationId: urlId && OBJECT_ID.test(urlId) ? urlId : null,
    model,
    noteIds,
    onConversation: ({ conversationId, title }) =>
      setConversations((prev) => [
        { _id: conversationId, title, updatedAt: new Date().toISOString() },
        ...prev.filter((c) => c._id !== conversationId),
      ]),
    onLoaded: (saved) => {
      setNoteIds(saved.noteIds.slice(0, MAX_SCOPE_NOTES));
      const savedModel = resolveModelId(saved.lastModel);
      if (savedModel) setModel(savedModel);
    },
    onUsage: usage.apply,
  });

  useEffect(() => {
    fetch("/api/chat/conversations")
      .then((res) => res.json())
      .then((body) => setConversations(() => body.conversations ?? []))
      .catch(() => {})
      .finally(() => setLoaded(true));
  }, [setConversations]);

  useEffect(() => {
    fetch("/api/chat/models")
      .then((res) => res.json())
      .then((body) => {
        const list: ModelInfo[] = body.models ?? [];
        setModels(writeCache(MODELS_KEY, list));
        const first = list.find((m) => isModelId(m.id));
        setModel((current) => (list.some((m) => m.id === current) || !first ? current : (first.id as ModelId)));
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    fetchReadyNotes().then(
      (notes) => setScopeNotes({ status: "ready", notes }),
      () => setScopeNotes({ status: "error", notes: [] }),
    );
  }, []);

  function retryNotes() {
    setScopeNotes({ status: "loading", notes: [] });
    fetchReadyNotes().then(
      (notes) => setScopeNotes({ status: "ready", notes }),
      () => setScopeNotes({ status: "error", notes: [] }),
    );
  }

  const conversationId = chat.conversationId;
  function openSource(citation: Citation, trigger: HTMLElement) {
    setSource({ citation, trigger, conversationId });
  }
  function closeSource() {
    setSource(null);
    if (source?.trigger.isConnected) source.trigger.focus();
  }
  // A source opened in another conversation never shows in this one.
  const shownSource = source && source.conversationId === conversationId ? source : null;

  function openConversation(id: string) {
    setListOpen(false);
    setSource(null);
    void chat.openConversation(id);
  }

  function startNewChat() {
    setListOpen(false);
    setSource(null);
    setNoteIds([]);
    void chat.newChat();
  }

  async function deleteConversation(id: string) {
    const res = await fetch(`/api/chat/conversations/${id}`, { method: "DELETE" });
    if (!res.ok) return;
    setConversations((prev) => prev.filter((c) => c._id !== id));
    if (chat.conversationId === id) startNewChat();
  }

  const labelOf = (id: ModelId) => models.find((m) => m.id === id)?.label ?? MODEL_LABELS[id];
  /** The other model, when it isn't known to have used up today's allowance too. */
  const otherWithRoom = (id: ModelId) => {
    const other = MODEL_IDS.find((m) => m !== id);
    const otherUsage = other ? usage.models?.find((u) => u.modelId === other) : undefined;
    return other && !(otherUsage && isExhausted(otherUsage)) ? other : undefined;
  };

  // The selected model's daily allowance is used up: the input shows the notice and only sending is blocked
  // (the model picker stays usable, so picking a model with allowance left re-enables sending).
  const selectedUsage = usage.models?.find((u) => u.modelId === model);
  const allowanceOther = selectedUsage && isExhausted(selectedUsage) ? otherWithRoom(model) : undefined;
  const allowanceNotice =
    selectedUsage && isExhausted(selectedUsage) ? (
      <LimitNotice
        limit={{ scope: "allowance", modelId: model, modelLabel: selectedUsage.label, resetAt: selectedUsage.resetAt }}
        switchTo={allowanceOther ? { label: labelOf(allowanceOther), onSelect: () => setModel(allowanceOther) } : null}
      />
    ) : null;

  // A reached model limit or allowance: offer the other model; once it is selected, Retry is free.
  const limit = chat.limit;
  const limitedModel = limit?.scope === "model" || limit?.scope === "allowance" ? limit.modelId : undefined;
  const otherModel = limitedModel ? otherWithRoom(limitedModel) : undefined;
  const switched = !!limitedModel && model !== limitedModel;
  let limitNotice: React.ReactNode = null;
  if (limit?.scope === "allowance" && allowanceNotice) {
    limitNotice = <></>; // already shown at the input; this keeps the thread from repeating it as an error
  } else if (limit) {
    limitNotice = (
      <LimitNotice
        limit={limit}
        onRetry={() => void chat.retry()}
        retryNow={switched}
        switchTo={otherModel && !switched ? { label: labelOf(otherModel), onSelect: () => setModel(otherModel) } : null}
      />
    );
  }

  const sidebarProps = {
    conversations,
    activeId: chat.conversationId,
    onSelect: openConversation,
    onNew: startNewChat,
    onDelete: deleteConversation,
    loading: !loaded,
  };

  return (
    // Fixed height (viewport minus header + main padding) so messages scroll inside this pane and the
    // input stays pinned at the bottom. Below md it also clears the bottom tab bar (4rem + safe area).
    <div className="flex h-[calc(100dvh-7.25rem)] max-md:h-[calc(100dvh-11.25rem-env(safe-area-inset-bottom))]">
      {/* Every other dashboard page has a visible h1; chat's layout has no room for one. */}
      <h1 className="sr-only">Chat</h1>
      {/* With a source open the chat needs the room: the list becomes the drawer below 2xl too. */}
      <ConversationSidebar className={shownSource ? "hidden 2xl:flex" : "hidden md:flex"} {...sidebarProps} />
      {listOpen && (
        <div className={`fixed inset-0 z-30 ${shownSource ? "2xl:hidden" : "md:hidden"}`}>
          <div aria-hidden="true" className="absolute inset-0 bg-black/50" onClick={() => setListOpen(false)} />
          <ConversationSidebar
            className="absolute inset-y-0 left-0 w-72 border-r border-border bg-background shadow-2xl"
            {...sidebarProps}
          />
        </div>
      )}
      <SourceViewerProvider onOpen={openSource}>
        <div className="flex min-w-0 flex-1 flex-col gap-4 p-4">
          <button
            type="button"
            onClick={() => setListOpen(true)}
            className={`self-start rounded-lg border border-border bg-card/60 px-3 py-1.5 text-xs text-foreground transition-colors duration-150 hover:border-accent-from/60 focus:outline-none focus-visible:border-accent-from/60 ${shownSource ? "2xl:hidden" : "md:hidden"}`}
          >
            Chats
          </button>
          <ChatThread
            messages={chat.messages}
            status={chat.status}
            errorText={chat.errorText ?? chat.loadError}
            onRetry={chat.errorText ? () => void chat.retry() : undefined}
            loading={chat.loading}
            limitNotice={limitNotice}
          />
          {allowanceNotice}
          <ChatInput
            onSend={(text) => void chat.send(text)}
            onStop={() => void chat.stop()}
            busy={chat.busy}
            disabled={chat.loading}
            sendDisabled={!!allowanceNotice}
            models={
              models.length > 0
                ? models.map((m) => ({ id: m.id, label: m.label, description: m.description }))
                : // Before /api/chat/models answers: the same plain-language labels,
                  // so the picker never flashes a technical id.
                  MODEL_IDS.map((id) => ({ id, label: MODEL_LABELS[id], description: MODEL_DESCRIPTIONS[id] }))
            }
            selectedModel={model}
            onModelChange={(id) => isModelId(id) && setModel(id)}
            scopePicker={
              <NoteScopePicker
                notes={scopeNotes.notes}
                status={scopeNotes.status}
                onRetry={retryNotes}
                selected={noteIds}
                onChange={setNoteIds}
                disabled={chat.busy || chat.loading}
              />
            }
          />
          <UsageMeter models={usage.models} modelId={model} className="-mt-2" />
        </div>
      </SourceViewerProvider>
      {shownSource && (
        // Beside the chat on md+; a full-screen sheet on phones.
        <div className="fixed inset-0 z-40 bg-background md:static md:z-auto md:w-[45%] md:min-w-95 md:shrink-0 md:border-l md:border-border md:bg-transparent">
          <SourcePanel citation={shownSource.citation} onClose={closeSource} />
        </div>
      )}
    </div>
  );
}

export default function ChatPage() {
  // useSearchParams (the `?c=` conversation) needs a Suspense boundary.
  return (
    <Suspense fallback={null}>
      <ChatView />
    </Suspense>
  );
}
