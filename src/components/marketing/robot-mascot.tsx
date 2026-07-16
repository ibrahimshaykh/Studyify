"use client";

import { useEffect, useRef, useState } from "react";

export function pointerToEyeOffset(
  pointerX: number,
  pointerY: number,
  eyeCenterX: number,
  eyeCenterY: number,
  maxOffset: number,
): { x: number; y: number } {
  const dx = pointerX - eyeCenterX;
  const dy = pointerY - eyeCenterY;
  const distance = Math.hypot(dx, dy);
  if (distance === 0) return { x: 0, y: 0 };
  const clamped = Math.min(distance, maxOffset);
  return { x: (dx / distance) * clamped, y: (dy / distance) * clamped };
}

const MAX_EYE_OFFSET = 6;

export function RobotMascot() {
  const faceRef = useRef<HTMLDivElement>(null);
  const [pointer, setPointer] = useState({ x: 0, y: 0 });

  useEffect(() => {
    function handlePointerMove(event: PointerEvent) {
      setPointer({ x: event.clientX, y: event.clientY });
    }
    window.addEventListener("pointermove", handlePointerMove);
    return () => window.removeEventListener("pointermove", handlePointerMove);
  }, []);

  const rect = faceRef.current?.getBoundingClientRect();
  const eyeCenterX = rect ? rect.left + rect.width / 2 : 0;
  const eyeCenterY = rect ? rect.top + rect.height / 2 : 0;
  const offset = pointerToEyeOffset(pointer.x, pointer.y, eyeCenterX, eyeCenterY, MAX_EYE_OFFSET);

  return (
    <div
      ref={faceRef}
      aria-hidden="true"
      className="pointer-events-none fixed bottom-8 right-8 z-10 hidden h-20 w-20 rounded-2xl border bg-card shadow-lg sm:flex sm:items-center sm:justify-center sm:gap-3"
    >
      {[0, 1].map((eye) => (
        <span
          key={eye}
          className="relative h-6 w-6 rounded-full bg-foreground/10"
        >
          <span
            className="absolute left-1/2 top-1/2 h-2.5 w-2.5 rounded-full bg-foreground transition-transform duration-75"
            style={{ transform: `translate(calc(-50% + ${offset.x}px), calc(-50% + ${offset.y}px))` }}
          />
        </span>
      ))}
    </div>
  );
}
