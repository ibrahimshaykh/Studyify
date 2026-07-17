"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { motion, useReducedMotion, useSpring } from "framer-motion";
import { useEffect, useRef, type ReactNode } from "react";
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

/**
 * Magnetic pull (px) for a nav item whose center is offset from the cursor
 * by (dx, dy): zero at the center and at/beyond `radius`, peaking at
 * `maxPull` halfway out, always pointing toward the cursor. The smooth
 * zero-at-both-ends curve means there's no jump when the cursor crosses the
 * proximity boundary.
 */
export function magneticOffset(
  dx: number,
  dy: number,
  radius: number,
  maxPull: number,
): { x: number; y: number } {
  const distance = Math.hypot(dx, dy);
  if (distance === 0 || distance >= radius) return { x: 0, y: 0 };
  const n = distance / radius;
  const magnitude = 4 * maxPull * n * (1 - n);
  return { x: (dx / distance) * magnitude, y: (dy / distance) * magnitude };
}

const MAGNET_RADIUS_PX = 100;
const MAGNET_MAX_PULL_PX = 5;
const MAGNET_SPRING = { stiffness: 320, damping: 22, mass: 0.5 };

/**
 * Wraps a nav item so it subtly drifts toward a nearby cursor and springs
 * back when it leaves — the whole nav column is the listening area, so items
 * start leaning before the pointer even reaches them.
 */
function MagneticItem({ children, disabled }: { children: ReactNode; disabled: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const x = useSpring(0, MAGNET_SPRING);
  const y = useSpring(0, MAGNET_SPRING);

  useEffect(() => {
    const element = ref.current;
    if (disabled || !element) return;
    const nav = element.closest("nav");
    if (!nav) return;

    function onPointerMove(event: PointerEvent) {
      if (!element) return;
      const rect = element.getBoundingClientRect();
      const offset = magneticOffset(
        event.clientX - (rect.left + rect.width / 2),
        event.clientY - (rect.top + rect.height / 2),
        MAGNET_RADIUS_PX,
        MAGNET_MAX_PULL_PX,
      );
      x.set(offset.x);
      y.set(offset.y);
    }
    function onPointerLeave() {
      x.set(0);
      y.set(0);
    }

    nav.addEventListener("pointermove", onPointerMove);
    nav.addEventListener("pointerleave", onPointerLeave);
    return () => {
      nav.removeEventListener("pointermove", onPointerMove);
      nav.removeEventListener("pointerleave", onPointerLeave);
    };
  }, [disabled, x, y]);

  if (disabled) return <>{children}</>;
  return (
    <motion.div ref={ref} style={{ x, y }}>
      {children}
    </motion.div>
  );
}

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
            <MagneticItem key={href} disabled={prefersReducedMotion === true}>
            <Link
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
            </MagneticItem>
          );
        })}
      </div>
    </nav>
  );
}
