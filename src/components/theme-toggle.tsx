"use client";

import { useState } from "react";
import { Moon, Sun } from "lucide-react";
import { useTheme } from "next-themes";
import { Button } from "@/components/ui/button";

export function ThemeToggle() {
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
    const transition = document.startViewTransition(() => {
      setTheme(nextTheme);
    });
    transition.finished.finally(() => setIsTransitioning(false));
  }

  return (
    <Button
      variant="ghost"
      size="icon"
      onClick={handleClick}
      disabled={isTransitioning}
      aria-label="Toggle theme"
    >
      <Sun className="h-5 w-5 dark:hidden" />
      <Moon className="hidden h-5 w-5 dark:block" />
    </Button>
  );
}
