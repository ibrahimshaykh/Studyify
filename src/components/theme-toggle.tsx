"use client";

import { useState } from "react";
import { Moon, Sun } from "lucide-react";
import { useTheme } from "next-themes";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function ThemeToggle({ className }: { className?: string } = {}) {
  const { resolvedTheme, setTheme } = useTheme();
  const [isTransitioning, setIsTransitioning] = useState(false);

  function handleClick(event: React.MouseEvent<HTMLButtonElement>) {
    if (isTransitioning) return;
    const nextTheme = resolvedTheme === "dark" ? "light" : "dark";

    if (typeof document === "undefined" || !("startViewTransition" in document)) {
      setTheme(nextTheme);
      return;
    }

    const x = event.clientX;
    const y = event.clientY;
    const maxRadius = Math.hypot(
      Math.max(x, window.innerWidth - x),
      Math.max(y, window.innerHeight - y),
    );
    document.documentElement.style.setProperty("--theme-wave-x", `${x}px`);
    document.documentElement.style.setProperty("--theme-wave-y", `${y}px`);
    document.documentElement.style.setProperty("--theme-wave-radius", `${maxRadius}px`);

    setIsTransitioning(true);
    // Let heavy always-animating surfaces (the WebGL hero scene) freeze
    // their render loops for the duration of the wave, so the view
    // transition isn't competing with them for GPU/main-thread time.
    window.dispatchEvent(new Event("studify:theme-wave-start"));
    const transition = document.startViewTransition(() => {
      setTheme(nextTheme);
    });
    transition.finished.finally(() => {
      window.dispatchEvent(new Event("studify:theme-wave-end"));
      setIsTransitioning(false);
    });
  }

  return (
    <Button
      variant="ghost"
      size="icon"
      onClick={handleClick}
      disabled={isTransitioning}
      aria-label="Toggle theme"
      className={cn(className)}
    >
      <Sun className="h-5 w-5 dark:hidden" />
      <Moon className="hidden h-5 w-5 dark:block" />
    </Button>
  );
}
