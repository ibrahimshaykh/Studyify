"use client";

import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

type ActivityPoint = { date: string; notes: number; conversations: number; summaries: number; quizzes: number };

// Series colors come from the theme's --color-chart-* tokens (globals.css):
// the two brand accents plus a teal and an indigo, validated as a set for
// colorblind separation and surface contrast in both light and dark mode.
// Each bar is filled with a vertical fade of its token (full strength at the
// top, ~55% at the base) for a lit-from-above bioluminescent read.
const SERIES = [
  { dataKey: "notes", name: "Notes", token: "var(--color-chart-1)", gradientId: "activity-grad-notes" },
  { dataKey: "conversations", name: "Chats", token: "var(--color-chart-2)", gradientId: "activity-grad-chats" },
  { dataKey: "summaries", name: "Summaries", token: "var(--color-chart-3)", gradientId: "activity-grad-summaries" },
  { dataKey: "quizzes", name: "Quizzes", token: "var(--color-chart-4)", gradientId: "activity-grad-quizzes" },
] as const;

export function ActivityChart({ data }: { data: ActivityPoint[] }) {
  return (
    <div className="h-64 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} barCategoryGap="28%">
          <defs>
            {SERIES.map((series) => (
              <linearGradient key={series.gradientId} id={series.gradientId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={series.token} stopOpacity={1} />
                <stop offset="100%" stopColor={series.token} stopOpacity={0.55} />
              </linearGradient>
            ))}
          </defs>
          {/* muted-foreground (not border) at low opacity: the border token
              is too close to the card surface in light mode, which made the
              grid invisible there. Horizontal lines only -- calmer. */}
          <CartesianGrid
            strokeDasharray="3 6"
            stroke="var(--color-muted-foreground)"
            strokeOpacity={0.3}
            vertical={false}
          />
          <XAxis
            dataKey="date"
            tick={{ fontSize: 11, fill: "var(--color-muted-foreground)" }}
            tickFormatter={(d: string) => d.slice(5)}
            tickLine={false}
            axisLine={{ stroke: "var(--color-muted-foreground)", strokeOpacity: 0.3 }}
            tickMargin={8}
          />
          <YAxis
            allowDecimals={false}
            tick={{ fontSize: 11, fill: "var(--color-muted-foreground)" }}
            tickLine={false}
            axisLine={false}
            width={28}
          />
          <Tooltip
            cursor={{ fill: "var(--color-muted)", opacity: 0.4 }}
            contentStyle={{
              backgroundColor: "color-mix(in srgb, var(--color-popover) 92%, transparent)",
              border: "1px solid var(--color-border)",
              borderRadius: 12,
              boxShadow: "0 8px 30px rgb(0 0 0 / 0.18), 0 0 18px var(--color-accent-glow)",
              color: "var(--color-popover-foreground)",
              fontSize: 12,
              padding: "10px 12px",
            }}
            labelStyle={{ color: "var(--color-popover-foreground)", fontWeight: 600, marginBottom: 4 }}
            itemStyle={{ padding: 0 }}
          />
          <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12, paddingTop: 8 }} />
          {SERIES.map((series) => (
            <Bar
              key={series.dataKey}
              dataKey={series.dataKey}
              stackId="a"
              fill={`url(#${series.gradientId})`}
              name={series.name}
              maxBarSize={26}
              // Every segment gets the same soft cap: rounding only the
              // topmost series leaves square days wherever that series is
              // zero, which reads as a rendering bug rather than a style.
              radius={[4, 4, 0, 0] as [number, number, number, number]}
              // Surface-colored hairline between stacked segments so adjacent
              // series stay separable even where hues are close.
              stroke="var(--color-background)"
              strokeWidth={1}
            />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
