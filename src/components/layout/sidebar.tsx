"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { motion, useReducedMotion, useSpring } from "framer-motion";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  LayoutDashboard,
  FileText,
  MessageSquare,
  Sparkles,
  BrainCircuit,
  BarChart3,
  PanelLeftClose,
  PanelLeftOpen,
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

const EXPANDED_WIDTH = 256;
const COLLAPSED_WIDTH = 84;
const COLLAPSE_STORAGE_KEY = "studify:sidebar-collapsed";
const WIDTH_SPRING = { type: "spring", stiffness: 300, damping: 30 } as const;

export function Sidebar() {
  const pathname = usePathname();
  const prefersReducedMotion = useReducedMotion();
  const [collapsed, setCollapsed] = useState(false);
  const [isNarrow, setIsNarrow] = useState(false);

  // localStorage is read after mount (not in the initializer) so the
  // server-rendered expanded sidebar never mismatches on hydration.
  useEffect(() => {
    setCollapsed(localStorage.getItem(COLLAPSE_STORAGE_KEY) === "true");
  }, []);

  // On phone-width screens the expanded 256px rail would eat two-thirds of
  // the viewport, so narrow screens always get the compact icon rail and
  // the expand toggle disappears (the stored preference still applies once
  // the screen is wide again).
  useEffect(() => {
    const query = window.matchMedia("(max-width: 767px)");
    const update = () => setIsNarrow(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  const railCollapsed = collapsed || isNarrow;

  function toggleCollapsed() {
    setCollapsed((current) => {
      localStorage.setItem(COLLAPSE_STORAGE_KEY, String(!current));
      return !current;
    });
  }

  return (
    // No overflow-hidden here: the collapsed rail's hover tooltips extend
    // past the nav's right edge and must not be clipped. Nothing inside is
    // wider than the rail while collapsed (labels are unmounted).
    // No h-full here: a percentage height against the auto-height flex parent
    // collapses to the content's own height, so the rail's background used to
    // stop partway down the page with a hard corner. Flexbox's default
    // align-items: stretch is what actually pins it to the full column.
    <motion.nav
      className="flex shrink-0 flex-col self-stretch border-r border-sidebar-border bg-sidebar/35 p-4 dark:bg-sidebar/70"
      initial={false}
      animate={{ width: railCollapsed ? COLLAPSED_WIDTH : EXPANDED_WIDTH }}
      transition={prefersReducedMotion ? { duration: 0 } : WIDTH_SPRING}
    >
      <div className={cn("mb-6 flex items-center gap-2", railCollapsed ? "justify-center" : "justify-between px-2")}>
        {!railCollapsed && (
          <Link href="/dashboard" aria-label="Studify" className="text-xl font-semibold">
            <AnimatedGradientText>Studify</AnimatedGradientText>
          </Link>
        )}
        {!isNarrow && (
          <button
            type="button"
            onClick={toggleCollapsed}
            aria-expanded={!railCollapsed}
            aria-label={railCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-border/60 bg-card/50 text-muted-foreground transition-colors hover:border-accent-from/50 hover:text-foreground"
          >
            {railCollapsed ? <PanelLeftOpen className="h-4.5 w-4.5" /> : <PanelLeftClose className="h-4.5 w-4.5" />}
          </button>
        )}
      </div>
      <div className="flex flex-col gap-1.5">
        {links.map(({ href, label, icon: Icon }) => {
          const isActive = pathname === href;
          return (
            <MagneticItem key={href} disabled={prefersReducedMotion === true}>
            <Link
              href={href}
              aria-current={isActive ? "page" : undefined}
              aria-label={label}
              className={cn(
                "group relative flex items-center gap-3 rounded-xl text-sm font-medium",
                railCollapsed ? "justify-center p-2" : "px-2.5 py-2",
                isActive ? "text-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {/* One shared layoutId means framer-motion animates this pill
                  BETWEEN nav items as the route changes -- it slides and
                  springs to the newly active link instead of blinking. */}
              {isActive &&
                (prefersReducedMotion ? (
                  <span className="absolute inset-0 rounded-xl border border-border bg-accent" />
                ) : (
                  <motion.span
                    layoutId="sidebar-active-pill"
                    className="absolute inset-0 rounded-xl border border-border bg-accent"
                    transition={{ type: "spring", stiffness: 380, damping: 32 }}
                  />
                ))}
              {/* Icon chip: the active section's icon sits on the brand
                  gradient with a bioluminescent halo; inactive chips are
                  quiet glass squares. */}
              <span
                className={cn(
                  "relative flex h-9 w-9 shrink-0 items-center justify-center rounded-lg transition-all duration-200",
                  isActive
                    ? "bg-accent-gradient text-white shadow-[0_0_14px_var(--color-accent-glow)]"
                    : "border border-border/60 bg-card/50 text-muted-foreground group-hover:border-accent-from/40 group-hover:text-foreground",
                )}
              >
                <Icon className="h-4.5 w-4.5 transition-transform duration-200 group-hover:scale-110" />
              </span>
              {!railCollapsed && (
                <>
                  <span className="relative">{label}</span>
                  {/* Accent tick that marks the active section, echoing the
                      landing page's gradient identity. */}
                  {isActive && (
                    <span className="relative ml-auto h-5 w-1 rounded-full bg-accent-gradient" />
                  )}
                </>
              )}
              {/* Collapsed rail: a rounded glass tooltip in place of the
                  browser's sharp-cornered native title box. */}
              {railCollapsed && (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute left-full top-1/2 z-20 ml-3 -translate-y-1/2 whitespace-nowrap rounded-xl border border-border bg-popover px-3 py-1.5 text-xs font-medium text-popover-foreground opacity-0 shadow-[0_8px_24px_rgb(0_0_0/0.25),0_0_12px_var(--color-accent-glow)] transition-opacity duration-150 group-hover:opacity-100"
                >
                  {label}
                </span>
              )}
            </Link>
            </MagneticItem>
          );
        })}
      </div>
    </motion.nav>
  );
}
