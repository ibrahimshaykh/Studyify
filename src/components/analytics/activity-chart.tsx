"use client";

import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

type ActivityPoint = { date: string; notes: number; conversations: number; summaries: number; quizzes: number };

export function ActivityChart({ data }: { data: ActivityPoint[] }) {
  return (
    <div className="h-64 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data}>
          <CartesianGrid strokeDasharray="3 3" className="stroke-border" />
          <XAxis dataKey="date" tick={{ fontSize: 11 }} tickFormatter={(d: string) => d.slice(5)} />
          <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
          <Tooltip />
          <Legend />
          <Bar dataKey="notes" stackId="a" fill="var(--color-accent-from)" name="Notes" />
          <Bar dataKey="conversations" stackId="a" fill="var(--color-accent-to)" name="Chats" />
          <Bar dataKey="summaries" stackId="a" fill="#22c55e" name="Summaries" />
          <Bar dataKey="quizzes" stackId="a" fill="#eab308" name="Quizzes" />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
