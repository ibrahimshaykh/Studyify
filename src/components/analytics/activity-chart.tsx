"use client";

import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

type ActivityPoint = { date: string; notes: number; conversations: number; summaries: number; quizzes: number };

// Series colors come from the theme's --color-chart-* tokens (globals.css):
// the two brand accents plus a teal and an indigo, validated as a set for
// colorblind separation and surface contrast in both light and dark mode.
const SERIES = [
  { dataKey: "notes", name: "Notes", fill: "var(--color-chart-1)" },
  { dataKey: "conversations", name: "Chats", fill: "var(--color-chart-2)" },
  { dataKey: "summaries", name: "Summaries", fill: "var(--color-chart-3)" },
  { dataKey: "quizzes", name: "Quizzes", fill: "var(--color-chart-4)" },
] as const;

export function ActivityChart({ data }: { data: ActivityPoint[] }) {
  return (
    <div className="h-64 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data}>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border)" />
          <XAxis
            dataKey="date"
            tick={{ fontSize: 11, fill: "var(--color-muted-foreground)" }}
            tickFormatter={(d: string) => d.slice(5)}
            stroke="var(--color-border)"
          />
          <YAxis
            allowDecimals={false}
            tick={{ fontSize: 11, fill: "var(--color-muted-foreground)" }}
            stroke="var(--color-border)"
          />
          <Tooltip
            cursor={{ fill: "var(--color-muted)", opacity: 0.5 }}
            contentStyle={{
              backgroundColor: "var(--color-popover)",
              border: "1px solid var(--color-border)",
              borderRadius: "var(--radius)",
              color: "var(--color-popover-foreground)",
              fontSize: 12,
            }}
          />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          {SERIES.map((series) => (
            <Bar
              key={series.dataKey}
              dataKey={series.dataKey}
              stackId="a"
              fill={series.fill}
              name={series.name}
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
