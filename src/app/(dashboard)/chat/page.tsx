"use client";

import { useCallback, useEffect, useState } from "react";
import { ChatInput } from "@/components/chat/chat-input";
import { ChatMessage } from "@/components/chat/chat-message";
import { ConversationSidebar } from "@/components/chat/conversation-sidebar";

type Message = {
  role: "user" | "assistant";
  content: string;
  sources?: { noteId: string; noteName: string }[];
  isError?: boolean;
};
type ConversationSummary = { _id: string; title: string; updatedAt: string };

const DEFAULT_MODEL = "llama-3.1-8b-instant";

export default function ChatPage() {
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [sending, setSending] = useState(false);

  const loadConversations = useCallback(async () => {
    const res = await fetch("/api/chat/conversations");
    const body = await res.json();
    setConversations(body.conversations ?? []);
  }, []);

  useEffect(() => {
    loadConversations();
  }, [loadConversations]);

  async function selectConversation(id: string) {
    setActiveId(id);
    const res = await fetch(`/api/chat/conversations/${id}`);
    const body = await res.json();
    setMessages(body.conversation?.messages ?? []);
  }

  function startNewConversation() {
    setActiveId(null);
    setMessages([]);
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
      body: JSON.stringify({ conversationId: activeId, model: DEFAULT_MODEL, content }),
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
          setActiveId(event.conversationId);
        } else if (event.type === "delta") {
          assistantText += event.text;
          setMessages((prev) => {
            const next = [...prev];
            next[next.length - 1] = { role: "assistant", content: assistantText, sources };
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
    <div className="flex h-full">
      <ConversationSidebar
        conversations={conversations}
        activeId={activeId}
        onSelect={selectConversation}
        onNew={startNewConversation}
        onDelete={deleteConversation}
      />
      <div className="flex flex-1 flex-col gap-4 p-4">
        <div className="flex-1 space-y-3 overflow-y-auto">
          {messages.map((m, i) => (
            <ChatMessage key={i} message={m} />
          ))}
        </div>
        <ChatInput onSend={sendMessage} disabled={sending} />
      </div>
    </div>
  );
}
