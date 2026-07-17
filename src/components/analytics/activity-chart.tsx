"use client";

import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

type ActivityPoint = { date: string; notes: number; conversations: number; summaries: number; quizzes: number };

// Series colors bind to the RAW --chart-* tokens (authored per-theme in
// globals.css), not the Tailwind-generated --color-chart-* aliases -- the
// alias chain resolved to gray/white in dark mode, washing the bars out.
// Each bar is filled with a vertical fade of its token (full strength at the
// top, ~55% at the base) for a lit-from-above bioluminescent read.
const SERIES = [
  { dataKey: "notes", name: "Notes", token: "var(--chart-1)", gradientId: "activity-grad-notes" },
  { dataKey: "conversations", name: "Chats", token: "var(--chart-2)", gradientId: "activity-grad-chats" },
  { dataKey: "summaries", name: "Summaries", token: "var(--chart-3)", gradientId: "activity-grad-summaries" },
  { dataKey: "quizzes", name: "Quizzes", token: "var(--chart-4)", gradientId: "activity-grad-quizzes" },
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
            stroke="var(--muted-foreground)"
            strokeOpacity={0.3}
            vertical={false}
          />
          <XAxis
            dataKey="date"
            tick={{ fontSize: 12, fill: "var(--foreground)", fillOpacity: 0.72 }}
            tickFormatter={(d: string) => d.slice(5)}
            tickLine={false}
            axisLine={{ stroke: "var(--muted-foreground)", strokeOpacity: 0.3 }}
            tickMargin={8}
          />
          <YAxis
            allowDecimals={false}
            tick={{ fontSize: 12, fill: "var(--foreground)", fillOpacity: 0.72 }}
            tickLine={false}
            axisLine={false}
            width={28}
          />
          <Tooltip
            cursor={{ fill: "var(--muted)", opacity: 0.4 }}
            contentStyle={{
              backgroundColor: "var(--popover)",
              border: "1px solid var(--border)",
              borderRadius: 12,
              boxShadow: "0 12px 32px rgb(0 0 0 / 0.25)",
              color: "var(--popover-foreground)",
              fontSize: 13,
              lineHeight: 1.6,
              padding: "10px 14px",
            }}
            labelStyle={{
              color: "var(--popover-foreground)",
              fontWeight: 600,
              fontSize: 13,
              marginBottom: 6,
            }}
            // Gradient fills can't drive per-item text color (recharts falls
            // back to a barely-readable gray), so items use the popover
            // foreground outright.
            itemStyle={{ color: "var(--popover-foreground)", padding: "1px 0" }}
          />
          <Legend
            iconType="circle"
            iconSize={8}
            wrapperStyle={{ fontSize: 12, paddingTop: 8, color: "var(--foreground)" }}
          />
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
              stroke="var(--background)"
              strokeWidth={1}
            />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
