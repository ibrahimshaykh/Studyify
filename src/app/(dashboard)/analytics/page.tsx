"use client";

import { useEffect, useState } from "react";
import { StatTile } from "@/components/analytics/stat-tile";
import { ActivityChart } from "@/components/analytics/activity-chart";
import { BorderBeam } from "@/components/magicui/border-beam";
import { Button } from "@/components/ui/button";
import { GlowCard } from "@/components/ui/glow-card";
import { TentacleLoader } from "@/components/ui/tentacle-loader";
import { Skeleton } from "@/components/ui/skeleton";
import { readCache, writeCache } from "@/lib/client-cache";
import { LimitNotice, limitFromErrorBody, type LimitInfo } from "@/components/chat/limit-notice";
import { MarkdownText } from "@/components/chat/markdown-content";

type Analytics = {
  totals: {
    notes: number;
    conversations: number;
    messages: number;
    summaries: number;
    quizzes: number;
    questions: number;
    chunks: number;
    storageBytes: number;
  };
  activity: { date: string; notes: number; conversations: number; summaries: number; quizzes: number }[];
  streak: { current: number; longest: number; activeDays: number };
  quizPerformance: { attemptsCount: number; averageScorePct: number; bestScorePct: number };
};

export default function AnalyticsPage() {
  // Seeded from the session cache: revisits paint the last-known stats
  // instantly (no full-page loader) and refresh in the background.
  const [data, setData] = useState<Analytics | null>(
    () => readCache<Analytics>("api:/api/analytics") ?? null
  );
  const [error, setError] = useState<string | null>(null);
  const [insights, setInsights] = useState<string | null>(null);
  const [loadingInsights, setLoadingInsights] = useState(false);
  // A reached limit (the daily AI allowance) is shown as a notice in the coach card.
  const [insightsLimit, setInsightsLimit] = useState<LimitInfo | null>(null);

  useEffect(() => {
    fetch("/api/analytics")
      .then(async (res) => {
        const body = await res.json();
        if (!res.ok) {
          setError(body.message ?? "Could not load analytics.");
          return;
        }
        setData(writeCache("api:/api/analytics", body));
      })
      .catch(() => setError("Could not load analytics."));
  }, []);

  async function loadInsights() {
    setLoadingInsights(true);
    setInsightsLimit(null);
    try {
      const res = await fetch("/api/analytics/insights");
      const body = await res.json();
      const reached = res.ok ? null : limitFromErrorBody(body);
      if (reached) {
        setInsightsLimit(reached);
        return;
      }
      setInsights(res.ok ? body.insights : (body.message ?? "Could not load insights."));
    } finally {
      setLoadingInsights(false);
    }
  }

  if (error) return <p className="text-sm text-destructive">{error}</p>;
  if (!data) {
    // Skeleton mirroring the real layout, so the page appears instantly and
    // only the numbers visibly load in.
    return (
      <div className="flex flex-col gap-6">
        <h1 className="text-2xl font-semibold">Analytics</h1>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {Array.from({ length: 8 }, (_, i) => (
            <Skeleton key={i} className="h-[86px] w-full" />
          ))}
        </div>
        <div className="relative">
          <Skeleton className="h-64 w-full" />
          <div className="absolute inset-0 flex items-center justify-center">
            <TentacleLoader label="Loading analytics" />
          </div>
        </div>
        <Skeleton className="h-28 w-full" />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-semibold">Analytics</h1>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatTile label="Notes" value={data.totals.notes} />
        <StatTile label="AI chats" value={data.totals.conversations} />
        <StatTile label="Summaries" value={data.totals.summaries} />
        <StatTile label="Quizzes" value={data.totals.quizzes} />
        <StatTile label="Questions" value={data.totals.questions} />
        <StatTile label="Storage used" value={data.totals.storageBytes} unit="bytes" />
        <StatTile label="Current streak" value={data.streak.current} />
        <StatTile label="Longest streak" value={data.streak.longest} />
      </div>

      <GlowCard className="group p-4">
        <span
          aria-hidden="true"
          className="absolute inset-x-0 top-0 h-0.5 bg-accent-gradient opacity-0 transition-opacity duration-200 group-hover:opacity-100"
        />
        <h2 className="mb-2 text-sm font-medium text-muted-foreground">Last 14 days</h2>
        <ActivityChart data={data.activity} />
        {/* Beam colors come from --color-accent-from/-to (theme tokens). */}
        <BorderBeam />
      </GlowCard>

      <GlowCard className="group p-4">
        <span
          aria-hidden="true"
          className="absolute inset-x-0 top-0 h-0.5 bg-accent-gradient opacity-0 transition-opacity duration-200 group-hover:opacity-100"
        />
        <h2 className="mb-2 text-sm font-medium text-muted-foreground">Quiz performance</h2>
        {data.quizPerformance.attemptsCount === 0 ? (
          <p className="text-sm text-muted-foreground">Take a quiz to see your performance here.</p>
        ) : (
          <div className="grid grid-cols-3 gap-3">
            <div>
              <p className="text-xs text-muted-foreground">Average score</p>
              <p className="text-xl font-semibold">{data.quizPerformance.averageScorePct}%</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Best score</p>
              <p className="text-xl font-semibold">{data.quizPerformance.bestScorePct}%</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Attempts</p>
              <p className="text-xl font-semibold">{data.quizPerformance.attemptsCount}</p>
            </div>
          </div>
        )}
        <BorderBeam />
      </GlowCard>

      {/* Clicks anywhere in this card -- including "Get insights" -- ripple
          outward through the GlowCard like a disturbance in still water. */}
      <GlowCard className="group flex flex-col gap-2 p-4">
        <span
          aria-hidden="true"
          className="absolute inset-x-0 top-0 h-0.5 bg-accent-gradient opacity-0 transition-opacity duration-200 group-hover:opacity-100"
        />
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-medium text-muted-foreground">Study coach</h2>
          <Button size="sm" variant="outline" onClick={loadInsights} disabled={loadingInsights}>
            {loadingInsights ? "Thinking…" : insights ? "Refresh" : "Get insights"}
          </Button>
        </div>
        {loadingInsights && <TentacleLoader label="Fetching insights" />}
        {insightsLimit && <LimitNotice limit={insightsLimit} />}
        {insights && (
          <div className="text-sm">
            <MarkdownText text={insights} />
          </div>
        )}
        <BorderBeam />
      </GlowCard>
    </div>
  );
}
