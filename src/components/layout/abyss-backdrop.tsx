"use client";

import { motion, useReducedMotion } from "framer-motion";
import { useEffect, useRef } from "react";

/**
 * New y (normalized 0..1, 0 = top) after rising for `dt` seconds at `speed`
 * (normalized units/sec). Wraps back to the bottom past the top — marine
 * snow drifting endlessly upward.
 */
export function riseWrap(y: number, speed: number, dt: number): number {
  const next = (y - speed * dt) % 1;
  return next < 0 ? next + 1 : next;
}

/** Bounded, periodic lateral sway for a drifting particle. */
export function wobbleOffset(
  t: number,
  amplitude: number,
  frequency: number,
  phase: number,
): number {
  return Math.sin(t * frequency + phase) * amplitude;
}

/**
 * Displacement (screen px) pushing a particle directly away from the cursor,
 * strongest at zero distance, fading linearly to zero at `radius`. Zero
 * vector outside the radius or exactly at the cursor.
 */
export function pointerPush2D(
  x: number,
  y: number,
  cursorX: number,
  cursorY: number,
  radius: number,
  strength: number,
): { x: number; y: number } {
  const dx = x - cursorX;
  const dy = y - cursorY;
  const distance = Math.hypot(dx, dy);
  if (distance === 0 || distance >= radius) return { x: 0, y: 0 };
  const push = (1 - distance / radius) * strength;
  return { x: (dx / distance) * push, y: (dy / distance) * push };
}

/**
 * Frame-rate-independent exponential ease of `current` toward `target`
 * (`rate` per second). Never overshoots — this is what makes the particle
 * displacement feel fluid instead of snapping.
 */
export function relaxToward(
  current: number,
  target: number,
  dt: number,
  rate: number,
): number {
  return current + (target - current) * (1 - Math.exp(-rate * dt));
}

const PLANKTON_COUNT = 80;
const RISE_SPEED_MIN = 0.006;
const RISE_SPEED_MAX = 0.028;
const WOBBLE_AMP_MIN = 0.004;
const WOBBLE_AMP_MAX = 0.016;
const WOBBLE_FREQ_MIN = 0.15;
const WOBBLE_FREQ_MAX = 0.5;
const RADIUS_MIN_PX = 0.6;
const RADIUS_MAX_PX = 1.7;
const ALPHA_MIN = 0.12;
const ALPHA_MAX = 0.45;
// Cursor influence: how far (px) the warp reaches and how far a particle at
// the cursor's exact position would be displaced.
const CURSOR_RADIUS_PX = 130;
const CURSOR_STRENGTH_PX = 34;
// How quickly a particle's displacement chases its target push (per second):
// low enough that the field visibly flows around the cursor path instead of
// teleporting with it.
const DISPLACE_RATE = 3.2;
const DPR_CAP = 1.5;

type Plankton = {
  x0: number;
  y0: number;
  riseSpeed: number;
  wobbleAmp: number;
  wobbleFreq: number;
  phase: number;
  radius: number;
  alpha: number;
  accent: boolean;
  // Persistent cursor displacement (px), eased each frame via relaxToward.
  ox: number;
  oy: number;
};

function randomInRange(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

function createPlankton(): Plankton[] {
  return Array.from({ length: PLANKTON_COUNT }, () => ({
    x0: Math.random(),
    y0: Math.random(),
    riseSpeed: randomInRange(RISE_SPEED_MIN, RISE_SPEED_MAX),
    wobbleAmp: randomInRange(WOBBLE_AMP_MIN, WOBBLE_AMP_MAX),
    wobbleFreq: randomInRange(WOBBLE_FREQ_MIN, WOBBLE_FREQ_MAX),
    phase: randomInRange(0, Math.PI * 2),
    radius: randomInRange(RADIUS_MIN_PX, RADIUS_MAX_PX),
    alpha: randomInRange(ALPHA_MIN, ALPHA_MAX),
    // Roughly a third of the field carries the accent color; the rest stays
    // a neutral foreground haze so the accent reads as bioluminescent
    // sparks, not a pink snowstorm.
    accent: Math.random() < 0.35,
    ox: 0,
    oy: 0,
  }));
}

/** Hex -> "r, g, b" for building rgba() strings; falls back to a soft gray. */
function hexToRgbTriplet(hex: string): string {
  const match = /^#?([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(hex.trim());
  if (!match) return "148, 163, 184";
  return `${parseInt(match[1], 16)}, ${parseInt(match[2], 16)}, ${parseInt(match[3], 16)}`;
}

function PlanktonField() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const particles = createPlankton();
    const dpr = Math.min(window.devicePixelRatio || 1, DPR_CAP);
    let width = 0;
    let height = 0;

    function resize() {
      if (!canvas) return;
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    }
    resize();

    // Accent + neutral particle colors from the live theme tokens; re-read
    // after the theme-toggle wave finishes so the field follows the theme.
    let accentRgb = "236, 72, 153";
    let neutralRgb = "148, 163, 184";
    function readColors() {
      const styles = getComputedStyle(document.documentElement);
      accentRgb = hexToRgbTriplet(styles.getPropertyValue("--accent-from"));
      neutralRgb = hexToRgbTriplet(styles.getPropertyValue("--foreground"));
    }
    readColors();

    const cursor = { x: -10_000, y: -10_000 };
    function onPointerMove(event: PointerEvent) {
      cursor.x = event.clientX;
      cursor.y = event.clientY;
    }
    function onPointerLeave() {
      cursor.x = -10_000;
      cursor.y = -10_000;
    }

    let frame = 0;
    let paused = false;
    let last = performance.now();
    // Marine snow doesn't need 60fps: drawing every other frame halves the
    // backdrop's steady-state cost and is imperceptible at these speeds.
    const MIN_FRAME_MS = 32;

    function tick(now: number) {
      frame = requestAnimationFrame(tick);
      if (!ctx) return;
      if (now - last < MIN_FRAME_MS) return;
      const dt = Math.min((now - last) / 1000, 0.1);
      last = now;
      const t = now / 1000;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      for (const p of particles) {
        const y = riseWrap(p.y0, p.riseSpeed, t) * height;
        const x = (p.x0 + wobbleOffset(t, p.wobbleAmp, p.wobbleFreq, p.phase)) * width;

        const push = pointerPush2D(x, y, cursor.x, cursor.y, CURSOR_RADIUS_PX, CURSOR_STRENGTH_PX);
        p.ox = relaxToward(p.ox, push.x, dt, DISPLACE_RATE);
        p.oy = relaxToward(p.oy, push.y, dt, DISPLACE_RATE);

        const rgb = p.accent ? accentRgb : neutralRgb;
        ctx.beginPath();
        ctx.arc(x + p.ox, y + p.oy, p.radius, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${rgb}, ${p.alpha})`;
        ctx.fill();
        // Soft halo on accent particles only -- a second faint disc, far
        // cheaper than canvas shadowBlur.
        if (p.accent) {
          ctx.beginPath();
          ctx.arc(x + p.ox, y + p.oy, p.radius * 3, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(${rgb}, ${p.alpha * 0.15})`;
          ctx.fill();
        }
      }
    }

    function start() {
      if (paused || frame) return;
      last = performance.now();
      frame = requestAnimationFrame(tick);
    }
    function stop() {
      cancelAnimationFrame(frame);
      frame = 0;
    }
    function onVisibility() {
      if (document.hidden) stop();
      else start();
    }
    // Same courtesy the hero scene extends: freeze while the theme-toggle
    // wave view transition runs, then re-read the flipped theme colors.
    function onWaveStart() {
      paused = true;
      stop();
    }
    function onWaveEnd() {
      paused = false;
      readColors();
      start();
    }

    start();
    window.addEventListener("resize", resize);
    window.addEventListener("pointermove", onPointerMove);
    document.documentElement.addEventListener("pointerleave", onPointerLeave);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("studify:theme-wave-start", onWaveStart);
    window.addEventListener("studify:theme-wave-end", onWaveEnd);
    return () => {
      stop();
      window.removeEventListener("resize", resize);
      window.removeEventListener("pointermove", onPointerMove);
      document.documentElement.removeEventListener("pointerleave", onPointerLeave);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("studify:theme-wave-start", onWaveStart);
      window.removeEventListener("studify:theme-wave-end", onWaveEnd);
    };
  }, []);

  return <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />;
}

// One slow traversal of the viewport takes ~2 minutes; the contraction
// pulse rides on top at a jellyfish's resting rhythm.
const DRIFT_DURATION_S = 130;
const PULSE_DURATION_S = 7;

function JellyfishSilhouette() {
  return (
    <motion.div
      className="absolute left-[-10%] top-[55%] h-[52vmin] w-[52vmin] will-change-transform"
      animate={{
        x: ["0vw", "55vw", "110vw"],
        y: ["0vh", "-38vh", "-10vh"],
        rotate: [8, -6, 10],
      }}
      transition={{ duration: DRIFT_DURATION_S, repeat: Infinity, ease: "linear" }}
    >
      <motion.svg
        viewBox="0 0 100 130"
        className="h-full w-full opacity-[0.05] blur-2xl will-change-transform dark:opacity-[0.07]"
        style={{ transformOrigin: "50% 30%" }}
        animate={{ scaleX: [1, 1.09, 0.95, 1], scaleY: [1, 0.88, 1.06, 1] }}
        transition={{ duration: PULSE_DURATION_S, repeat: Infinity, ease: "easeInOut" }}
      >
        <defs>
          <linearGradient id="abyss-jelly" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="var(--color-accent-from)" />
            <stop offset="100%" stopColor="var(--color-accent-to)" />
          </linearGradient>
        </defs>
        {/* Bell */}
        <path
          d="M 10 42 C 10 14, 90 14, 90 42 C 90 52, 76 56, 50 56 C 24 56, 10 52, 10 42 Z"
          fill="url(#abyss-jelly)"
        />
        {/* Tentacles */}
        <path d="M 24 54 C 20 76, 30 90, 22 116" stroke="url(#abyss-jelly)" strokeWidth="5" fill="none" strokeLinecap="round" />
        <path d="M 40 57 C 38 82, 46 96, 40 124" stroke="url(#abyss-jelly)" strokeWidth="5" fill="none" strokeLinecap="round" />
        <path d="M 58 57 C 60 80, 52 98, 60 122" stroke="url(#abyss-jelly)" strokeWidth="5" fill="none" strokeLinecap="round" />
        <path d="M 75 54 C 80 74, 70 92, 78 114" stroke="url(#abyss-jelly)" strokeWidth="5" fill="none" strokeLinecap="round" />
      </motion.svg>
    </motion.div>
  );
}

/**
 * The dashboard's deep-ocean ambience, layered behind everything: a massive
 * blurred jellyfish silhouette pulsing through the fog, plus a Canvas 2D
 * field of bioluminescent plankton drifting upward like marine snow and
 * flowing away from the cursor path. Purely decorative (aria-hidden), fully
 * skipped under prefers-reduced-motion, paused when the tab is hidden.
 */
export function AbyssBackdrop() {
  const prefersReducedMotion = useReducedMotion();
  if (prefersReducedMotion) return null;

  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
      <JellyfishSilhouette />
      <PlanktonField />
    </div>
  );
}
