import Link from "next/link";
import {
  LayoutDashboard,
  FileText,
  MessageSquare,
  Sparkles,
  BrainCircuit,
  BarChart3,
} from "lucide-react";

const links = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { href: "/notes", label: "Notes", icon: FileText },
  { href: "/chat", label: "Chat", icon: MessageSquare },
  { href: "/summaries", label: "Summaries", icon: Sparkles },
  { href: "/quizzes", label: "Quizzes", icon: BrainCircuit },
  { href: "/analytics", label: "Analytics", icon: BarChart3 },
];

export function Sidebar() {
  return (
    <nav className="flex h-full w-56 flex-col gap-1 border-r p-4">
      {links.map(({ href, label, icon: Icon }) => (
        <Link
          key={href}
          href={href}
          className="flex items-center gap-2 rounded-md px-3 py-2 text-sm hover:bg-accent"
        >
          <Icon className="h-4 w-4" />
          {label}
        </Link>
      ))}
    </nav>
  );
}
