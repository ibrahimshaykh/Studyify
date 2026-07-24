"use client";

import { useCallback, useEffect, useState } from "react";
import { ChatInput } from "@/components/chat/chat-input";
import { ChatMessage } from "@/components/chat/chat-message";
import { ConversationSidebar } from "@/components/chat/conversation-sidebar";
import { readCache, writeCache } from "@/lib/client-cache";

type Message = {
  role: "user" | "assistant";
  content: string;
  sources?: { noteId: string; noteName: string }[];
  noNotesMatched?: boolean;
  isError?: boolean;
};
type ConversationSummary = { _id: string; title: string; updatedAt: string };
type ModelInfo = { id: string; label: string; provider: string; available: boolean };

const DEFAULT_MODEL = "llama-3.1-8b-instant";

export default function ChatPage() {
  // Conversations + models seed from the session cache so revisits paint
  // instantly and refresh in the background.
  const [conversations, setConversationsState] = useState<ConversationSummary[]>(
    () => readCache<ConversationSummary[]>("api:/api/chat/conversations") ?? []
  );
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [sending, setSending] = useState(false);
  const [models, setModels] = useState<ModelInfo[]>(
    () => readCache<ModelInfo[]>("api:/api/chat/models") ?? []
  );
  const [selectedModel, setSelectedModel] = useState(DEFAULT_MODEL);
  // Sidebar skeletons show only on the true first visit (nothing cached yet).
  const [loaded, setLoaded] = useState(
    () => readCache<ConversationSummary[]>("api:/api/chat/conversations") !== undefined
  );
  // Phone layout: the conversation list lives in an overlay drawer instead
  // of a fixed 256px pane that would crush the chat area.
  const [listOpen, setListOpen] = useState(false);

  const setConversations = useCallback(
    (next: ConversationSummary[] | ((prev: ConversationSummary[]) => ConversationSummary[])) => {
      setConversationsState((prev) =>
        writeCache("api:/api/chat/conversations", typeof next === "function" ? next(prev) : next)
      );
    },
    []
  );

  const loadConversations = useCallback(async () => {
    const res = await fetch("/api/chat/conversations");
    const body = await res.json();
    setConversations(body.conversations ?? []);
    setLoaded(true);
  }, [setConversations]);

  useEffect(() => {
    loadConversations();
  }, [loadConversations]);

  useEffect(() => {
    fetch("/api/chat/models")
      .then((res) => res.json())
      .then((body) => {
        const list: ModelInfo[] = body.models ?? [];
        setModels(writeCache("api:/api/chat/models", list));
        if (list.length > 0 && !list.some((m) => m.id === DEFAULT_MODEL)) {
          setSelectedModel(list[0].id);
        }
      })
      .catch(() => {});
  }, []);

  async function selectConversation(id: string) {
    setActiveId(id);
    const res = await fetch(`/api/chat/conversations/${id}`);
    const body = await res.json();
    setMessages(body.conversation?.messages ?? []);
  }

  function startNewConversation() {
    setActiveId(null);
    setMessages([]);
    setSelectedModel(models.some((m) => m.id === DEFAULT_MODEL) ? DEFAULT_MODEL : (models[0]?.id ?? DEFAULT_MODEL));
  }

  async function deleteConversation(id: string) {
    await fetch(`/api/chat/conversations/${id}`, { method: "DELETE" });
    setConversations((prev) => prev.filter((c) => c._id !== id));
    if (activeId === id) startNewConversation();
  }

  async function sendMessage(content: string) {
    setMessages((prev) => [...prev, { role: "user", content }]);
    setSending(true);

    const res = await fetch("/api/chat/send", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ conversationId: activeId, model: selectedModel, content }),
    });

    if (!res.body) {
      setSending(false);
      return;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let assistantText = "";
    let sources: { noteId: string; noteName: string }[] = [];
    let noNotesMatched = false;

    setMessages((prev) => [...prev, { role: "assistant", content: "" }]);

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";

      for (const line of lines) {
        if (!line.trim()) continue;
        const event = JSON.parse(line);
        if (event.type === "start") {
          sources = event.sources ?? [];
          noNotesMatched = event.noNotesMatched ?? false;
          setActiveId(event.conversationId);
        } else if (event.type === "delta") {
          assistantText += event.text;
          setMessages((prev) => {
            const next = [...prev];
            next[next.length - 1] = { role: "assistant", content: assistantText, sources, noNotesMatched };
            return next;
          });
        } else if (event.type === "done") {
          loadConversations();
        } else if (event.type === "error") {
          setMessages((prev) => {
            const next = [...prev];
            next[next.length - 1] = { role: "assistant", content: event.message, isError: true };
            return next;
          });
        }
      }
    }

    setSending(false);
  }

  return (
    // Fixed height (viewport minus header + main padding) so messages scroll
    // INSIDE this pane and the input stays pinned at the bottom -- with an
    // auto height the whole page scrolled under the sticky header instead.
    <div className="flex h-[calc(100dvh-7.25rem)]">
      <ConversationSidebar
        className="hidden md:flex"
        conversations={conversations}
        activeId={activeId}
        onSelect={selectConversation}
        onNew={startNewConversation}
        onDelete={deleteConversation}
        loading={!loaded}
      />
      {/* Phone drawer: same list as an overlay, closing after any action. */}
      {listOpen && (
        <div className="fixed inset-0 z-30 md:hidden">
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-black/50"
            onClick={() => setListOpen(false)}
          />
          <ConversationSidebar
            className="absolute inset-y-0 left-0 w-72 border-r border-border bg-background shadow-2xl"
            conversations={conversations}
            activeId={activeId}
            onSelect={(id) => {
              void selectConversation(id);
              setListOpen(false);
            }}
            onNew={() => {
              startNewConversation();
              setListOpen(false);
            }}
            onDelete={deleteConversation}
            loading={!loaded}
          />
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-4 p-4">
        <button
          type="button"
          onClick={() => setListOpen(true)}
          className="self-start rounded-lg border border-border bg-card/60 px-3 py-1.5 text-xs text-foreground transition-colors duration-150 hover:border-accent-from/60 md:hidden"
        >
          Chats
        </button>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto">
          {messages.map((m, i) => (
            <ChatMessage key={i} message={m} />
          ))}
        </div>
        <ChatInput
          onSend={sendMessage}
          disabled={sending}
          models={models.map((m) => ({ id: m.id, label: m.label }))}
          selectedModel={selectedModel}
          onModelChange={setSelectedModel}
        />
      </div>
    </div>
  );
}
