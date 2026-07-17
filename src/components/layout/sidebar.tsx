"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { motion, useReducedMotion } from "framer-motion";
import {
  LayoutDashboard,
  FileText,
  MessageSquare,
  Sparkles,
  BrainCircuit,
  BarChart3,
} from "lucide-react";
import { AnimatedGradientText } from "@/components/magicui/animated-gradient-text";
import { cn } from "@/lib/utils";

const links = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { href: "/notes", label: "Notes", icon: FileText },
  { href: "/chat", label: "Chat", icon: MessageSquare },
  { href: "/summaries", label: "Summaries", icon: Sparkles },
  { href: "/quizzes", label: "Quizzes", icon: BrainCircuit },
  { href: "/analytics", label: "Analytics", icon: BarChart3 },
];

export function Sidebar() {
  const pathname = usePathname();
  const prefersReducedMotion = useReducedMotion();

  return (
    <nav className="flex h-full w-60 flex-col border-r border-sidebar-border bg-sidebar/70 p-4">
      <Link href="/dashboard" className="mb-6 px-3 text-xl font-semibold">
        <AnimatedGradientText>Studify</AnimatedGradientText>
      </Link>
      <div className="flex flex-col gap-1">
        {links.map(({ href, label, icon: Icon }) => {
          const isActive = pathname === href;
          return (
            <Link
              key={href}
              href={href}
              aria-current={isActive ? "page" : undefined}
              className={cn(
                "group relative flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium",
                isActive ? "text-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {/* One shared layoutId means framer-motion animates this pill
                  BETWEEN nav items as the route changes -- it slides and
                  springs to the newly active link instead of blinking. */}
              {isActive &&
                (prefersReducedMotion ? (
                  <span className="absolute inset-0 rounded-lg border border-border bg-accent" />
                ) : (
                  <motion.span
                    layoutId="sidebar-active-pill"
                    className="absolute inset-0 rounded-lg border border-border bg-accent"
                    transition={{ type: "spring", stiffness: 380, damping: 32 }}
                  />
                ))}
              <Icon
                className={cn(
                  "relative h-4 w-4 transition-transform duration-200 group-hover:scale-110",
                  isActive && "text-foreground",
                )}
              />
              <span className="relative">{label}</span>
              {/* Accent tick that marks the active section, echoing the
                  landing page's gradient identity. */}
              {isActive && (
                <span className="relative ml-auto h-5 w-1 rounded-full bg-accent-gradient" />
              )}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
