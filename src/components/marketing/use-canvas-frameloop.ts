"use client";

import { useEffect, useState } from "react";

/**
 * Whether an R3F Canvas's frameloop should run, as the exact `"always" |
 * "never"` value the `frameloop` prop on `<Canvas>` expects.
 *
 * Stops rendering in the two cases where it's pure waste or actively
 * harmful: the browser tab is hidden, or the theme-toggle wave view
 * transition is running (see ThemeToggle -- the wave visibly stutters if
 * WebGL keeps competing with it for GPU/main-thread time, and a frozen last
 * frame is imperceptible for the 0.6s wipe). Shared by every full-viewport
 * background Canvas on the marketing page -- neither pause reason is
 * specific to the capable or low-power hero tier.
 */
export function useCanvasFrameloop(): "always" | "never" {
  const [isTabVisible, setIsTabVisible] = useState(true);
  const [isThemeWaving, setIsThemeWaving] = useState(false);

  useEffect(() => {
    function handleVisibilityChange() {
      setIsTabVisible(!document.hidden);
    }
    function handleWaveStart() {
      setIsThemeWaving(true);
    }
    function handleWaveEnd() {
      setIsThemeWaving(false);
    }
    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("studify:theme-wave-start", handleWaveStart);
    window.addEventListener("studify:theme-wave-end", handleWaveEnd);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("studify:theme-wave-start", handleWaveStart);
      window.removeEventListener("studify:theme-wave-end", handleWaveEnd);
    };
  }, []);

  return isTabVisible && !isThemeWaving ? "always" : "never";
}
