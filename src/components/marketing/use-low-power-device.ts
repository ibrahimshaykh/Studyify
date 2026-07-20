"use client";

import { useEffect, useState } from "react";

/**
 * Coarse device-tier check: narrow (phone-width) viewports and machines
 * reporting few logical cores get the lighter quality tier immediately, on
 * the very first frame -- before anything has had a chance to actually run
 * slow. Deliberately cheap and imperfect: it catches phones and old
 * hardware, but a normal-width laptop with an integrated (non-dedicated) GPU
 * and a modern multi-core CPU sails straight through it, since neither
 * signal says anything about GPU capability. ScrollHeroScene covers that gap
 * separately with a runtime PerformanceMonitor that reacts to actually-
 * measured frame time instead of guessing from static specs.
 *
 * Lives in its own module (rather than scroll-hero-scene.tsx, which
 * re-exports it) so consumers outside the hero -- e.g. the auth backdrop --
 * don't pull the whole 3D scene module graph into their bundle just for this
 * one boolean.
 */
export function useIsLowPowerDevice(): boolean {
  const [isLowPower, setIsLowPower] = useState(false);
  useEffect(() => {
    const query = window.matchMedia("(max-width: 767px)");
    const cores = navigator.hardwareConcurrency ?? 8;
    const update = () => setIsLowPower(query.matches || cores <= 4);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return isLowPower;
}
