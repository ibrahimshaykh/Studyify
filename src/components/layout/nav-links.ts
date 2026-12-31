import { LayoutDashboard, FileText, MessageSquare, Sparkles, BrainCircuit, BarChart3 } from "lucide-react";

/** The app's sections, shared by the sidebar rail (md and up) and the phone tab bar. */
export const navLinks = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { href: "/notes", label: "Notes", icon: FileText },
  { href: "/chat", label: "Chat", icon: MessageSquare },
  { href: "/summaries", label: "Summaries", icon: Sparkles },
  { href: "/quizzes", label: "Quizzes", icon: BrainCircuit },
  { href: "/analytics", label: "Analytics", icon: BarChart3 },
];
