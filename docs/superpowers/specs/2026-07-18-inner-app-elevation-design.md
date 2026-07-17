# Inner-app elevation design

## Context

A full functional/perf/security audit of the `nextjs-rewrite` branch (2026-07-17/18) found the deep-sea premium visual pass (abyss backdrop, glow cards, magnetic nav) already landed and working well. The remaining complaint is about content, not visuals: several in-app pages feel sparse or are missing features that exist in the API but never reached the UI. This spec covers five targeted fixes, each independent and shippable on its own.

## 1. Dashboard: "pick up where you left off"

**Problem:** [dashboard/page.tsx](../../../src/app/(dashboard)/dashboard/page.tsx) is a hero heading plus five static nav shortcut cards. No stats, no activity, nothing that changes based on the user's actual data.

**Approach:** Don't duplicate Analytics' lifetime totals (that would be redundant). Instead, make the dashboard answer "what should I do right now":

- **Continue card** — the single most recently touched item across notes/chats/summaries/quizzes (by `updatedAt`/`createdAt`), shown prominently with a direct link to resume it (e.g., "Continue chatting about *Week_12.pdf*" → `/chat`). If the user has no data at all, this card is omitted and the empty state (existing hero + nav cards) is unchanged.
- **Streak strip** — a slim row showing current streak (flame + number) and longest streak, reusing `computeStreak` from `@/lib/analytics/streak`. (Note: there is no Settings page or daily-study-goal feature anywhere in this codebase — that was only ever part of the old deployed version, not this branch — so the "today's goal progress" idea from the original proposal is dropped. Streak alone is real, existing data.)
- **Nav grid** — the existing five `GlowCard` shortcuts stay, unchanged, below the above.

**Data:** A new `GET /api/dashboard/summary` route (auth + own-user only) returns `{ mostRecent: { kind: "note" | "chat" | "summary" | "quiz", title: string, href: string } | null, streak: { current: number; longest: number } }`. `mostRecent` queries each of the four collections for the user's single latest document by `updatedAt` (Note/Summary/Quiz) or `updatedAt` (Conversation, which already bumps on new messages) and picks the overall latest — four cheap indexed `findOne().sort({ updatedAt: -1 })` calls, not a heavy aggregation. `streak` reuses the same `activeDays` computation Analytics already does (note/conversation/summary/quiz active days -> `computeStreak`).

## 2. Chat: model picker

**Problem:** `/api/chat/models` returns the available model list, but [chat/page.tsx](../../../src/app/(dashboard)/chat/page.tsx) hardcodes `DEFAULT_MODEL` and [chat-input.tsx](../../../src/components/chat/chat-input.tsx) has no picker UI at all.

**Approach:**
- `ChatPage` fetches `/api/chat/models` once on mount, stores `models` and `selectedModel` (defaulting to the first/cheapest model) in state.
- `ChatInput` gains a `models` + `selectedModel` + `onModelChange` prop set and renders a small dropdown next to the Send button (matching the pill-style selector from the earlier design, restyled to the current theme).
- `sendMessage` uses `selectedModel` instead of the hardcoded constant.
- Selection persists for the active conversation and resets to the default when "New chat" is pressed. It is not persisted server-side (no schema change) — this is a lightweight per-session UI preference, not a durable setting.

## 3. Analytics: quiz performance section

**Problem:** Analytics has real content already (stat tiles, 14-day activity chart, streak, AI coach) but nothing reflects actual quiz *performance* — because until today's audit fix, attempts were never saved. They are now (`Quiz.attempts`, written via `PATCH /api/quizzes/[id]`).

**Approach:** Add a new card to the Analytics page: average score % across all attempts, best score %, and total attempts taken, computed server-side in `/api/analytics` (or a small addition to it) by aggregating `attempts` across the user's quizzes. If the user has zero attempts, the card shows an empty/prompt state ("Take a quiz to see your performance here") rather than being omitted, so it's discoverable.

## 4. Header de-frosting

**Problem:** The dashboard header ([layout.tsx](../../../src/app/(dashboard)/layout.tsx)) uses `bg-background/80 backdrop-blur-sm`, which over the near-black dark theme (`oklch(0.145 0 0)`) reads as a washed-out frosted strip rather than matching the page.

**Approach:** Change the header's background to solid `bg-background` (no opacity, no blur). The sidebar's existing translucency (`bg-sidebar/70`) is untouched — only the top header bar was flagged.

## 5. Summaries: inline expand

**Problem:** [summary-card.tsx](../../../src/components/summaries/summary-card.tsx) truncates content with `line-clamp-3` and no way to see the rest in-app (only via PDF/CSV download).

**Approach:** `SummaryCard` gets local `expanded` state. A "Show more" text button appears under the clamped text when the summary is long enough to be clamped; clicking it removes `line-clamp-3` and reveals the full summary, with the button relabeled "Show less" to collapse back. No modal, no API change.

## Testing

- `/api/dashboard/summary`: unit tests for auth, empty-state (no data), and correct "most recent" selection across mixed kinds.
- Chat model picker: component test that selecting a model changes the payload sent to `/api/chat/send`; existing send-flow tests updated if they assert on the hardcoded model.
- Analytics quiz performance: unit test for the aggregation (average/best/count) including the zero-attempts case.
- `SummaryCard`: component tests for expand/collapse toggle and that the button doesn't render for short (unclamped) summaries.
- Header: no test needed (pure CSS).

## Out of scope

- No changes to the marketing/landing pages or auth screens (already considered "perfect" per user).
- No changes to the sidebar's translucency.
- No server-side persistence of the chat model preference.
- No redesign of quiz-taking or note-upload flows (already verified working in the audit).
