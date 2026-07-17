"use client";

import { useMotionValue, useSpring, useTransform } from "framer-motion";
import { useEffect, useRef } from "react";

/**
 * Animates an integer counting up to `value` with a spring on mount and on
 * change. The target number is server-rendered as the initial text content
 * (no 0-then-count flash, and tests/crawlers always see the real value);
 * the spring only rewrites textContent client-side as an enhancement.
 */
export function NumberTicker({ value }: { value: number }) {
  const motionValue = useMotionValue(0);
  const spring = useSpring(motionValue, { duration: 800 });
  const display = useTransform(spring, (latest) => Math.round(latest).toString());
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    motionValue.set(value);
  }, [motionValue, value]);

  useEffect(() => {
    return display.on("change", (latest) => {
      if (ref.current) ref.current.textContent = latest;
    });
  }, [display]);

  return (
    <span ref={ref} aria-label={String(value)}>
      {value}
    </span>
  );
}
