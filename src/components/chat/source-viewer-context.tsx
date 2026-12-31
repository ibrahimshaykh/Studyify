"use client";

import { createContext, type ReactNode } from "react";
import type { Citation } from "@/lib/rag/types";

export type OpenSource = (citation: Citation, trigger: HTMLElement) => void;

/** Set by the chat page: PDF citations inside it open the source panel instead of linking away. */
export const SourceViewerContext = createContext<OpenSource | null>(null);

export function SourceViewerProvider({ onOpen, children }: { onOpen: OpenSource; children: ReactNode }) {
  return <SourceViewerContext.Provider value={onOpen}>{children}</SourceViewerContext.Provider>;
}
