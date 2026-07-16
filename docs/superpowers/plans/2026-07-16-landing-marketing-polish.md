# Landing & Marketing Polish (Phase 7 of 7) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the Bold & Premium marketing landing page and auth-screen treatment, then apply a restrained visual pass (gradient accent, Magic UI micro-moments) across the existing dashboard shell — the final phase before the new app replaces the old one.

**Architecture:** A new `(marketing)` route group holds an unauthenticated landing page built from copy-in Aceternity-style components (Spotlight, gradient text, Bento grid). Root `page.tsx` stops force-redirecting unauthenticated visitors to `/sign-in` and instead renders the marketing page for them, still redirecting signed-in users straight to `/dashboard`. The `(auth)` sign-in/sign-up screens get a lightweight spotlight treatment reusing the same Aceternity component. The `(dashboard)` shell (sidebar + header) gets a restrained pass: gradient logo/accent usage, active-link state — no heavy motion there per the spec's restraint rule. Magic UI micro-moments (shimmer button, animated number ticker) are added to the two places the spec calls out by name: primary marketing CTA and the analytics streak counter.

**Tech Stack:** Next.js 16 App Router, Tailwind v4 (CSS-first config, no `tailwind.config.ts`), shadcn/ui (`components.json`, `base-nova` style), Framer Motion (already a dependency, not yet consumed anywhere), Vitest + Testing Library.

## Global Constraints

- Dark theme is default (`defaultTheme="dark"`, `enableSystem={false}` in `src/app/layout.tsx:35`) — every new component must look correct in dark mode by default and be explicitly re-checked in light mode, not assumed via blind `dark:` inversion (design spec line 86).
- Heavy animation/spotlight/glow effects are confined to marketing + auth surfaces. The existing dashboard pages (`notes`, `chat`, `summaries`, `quizzes`, `analytics`) get calmer treatment only — no full redesign (design spec line 85).
- Reuse the existing accent tokens already defined in `src/app/globals.css` (`--accent-from`, `--accent-to`, `--accent-glow`, and the `@theme inline` computed `--background-image-accent-gradient`) — do not invent new color tokens.
- Aceternity UI and Magic UI are copy-in component libraries (not npm packages) — components are hand-written into `src/components/aceternity/` and `src/components/magicui/` respectively, styled with Tailwind + Framer Motion, matching the project's existing TypeScript/shadcn conventions.
- Every new interactive/logic component gets a Vitest + Testing Library test in the same style as `src/components/theme-toggle.test.tsx`. Pure decorative/animation wrappers with no conditional logic (e.g. a Spotlight glow div) do not need a dedicated test — same precedent as `ActivityChart` in Phase 6, which was implemented with no dedicated test because it's "a thin recharts wrapper over already-correct API data."
- `npm test && npm run build` must pass with zero failures before every commit in this plan.

---

### Task 1: Aceternity-style Spotlight component

**Files:**
- Create: `src/components/aceternity/spotlight.tsx`
- Test: `src/components/aceternity/spotlight.test.tsx`

**Interfaces:**
- Produces: `Spotlight` — `function Spotlight({ className }: { className?: string }): JSX.Element`. A purely decorative, absolutely-positioned radial-gradient glow div meant to sit inside a `relative` parent. Consumed by Task 2 (landing hero) and Task 5 (auth screens).

- [x] **Step 1: Write the failing test**

```tsx
// src/components/aceternity/spotlight.test.tsx
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Spotlight } from "./spotlight";

describe("Spotlight", () => {
  it("renders a decorative, non-interactive glow element", () => {
    const { container } = render(<Spotlight />);
    const el = container.firstElementChild;
    expect(el).not.toBeNull();
    expect(el).toHaveAttribute("aria-hidden", "true");
  });

  it("merges an extra className onto the root element", () => {
    const { container } = render(<Spotlight className="top-0" />);
    expect(container.firstElementChild).toHaveClass("top-0");
  });
});
```

- [x] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/components/aceternity/spotlight.test.tsx`
Expected: FAIL — `Cannot find module './spotlight'`

- [x] **Step 3: Implement**

```tsx
// src/components/aceternity/spotlight.tsx
import { cn } from "@/lib/utils";

export function Spotlight({ className }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        "pointer-events-none absolute -z-10 h-[60rem] w-[60rem] rounded-full blur-3xl",
        "bg-[radial-gradient(closest-side,var(--color-accent-from)_0%,var(--color-accent-to)_45%,transparent_70%)]",
        "opacity-20 dark:opacity-30",
        className,
      )}
    />
  );
}
```

- [x] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/components/aceternity/spotlight.test.tsx`
Expected: PASS (2 tests)

- [x] **Step 5: Run the full suite and build**

Run: `npm test && npm run build`
Expected: all tests pass, build succeeds.

- [x] **Step 6: Commit**

```bash
git add src/components/aceternity/spotlight.tsx src/components/aceternity/spotlight.test.tsx
git commit -m "feat: add Aceternity-style Spotlight glow component"
```

---

### Task 2: Magic UI micro-moments — ShimmerButton and AnimatedGradientText

**Files:**
- Create: `src/components/magicui/shimmer-button.tsx`
- Create: `src/components/magicui/animated-gradient-text.tsx`
- Test: `src/components/magicui/shimmer-button.test.tsx`
- Test: `src/components/magicui/animated-gradient-text.test.tsx`

**Interfaces:**
- Produces: `ShimmerButton` — `function ShimmerButton(props: React.ComponentProps<"button">): JSX.Element`, a `<button>` wrapper forwarding all native button props (`onClick`, `type`, `disabled`, `children`, etc.) plus the shimmer visual treatment. Consumed by Task 3 (landing hero CTA).
- Produces: `AnimatedGradientText` — `function AnimatedGradientText({ children, className }: { children: React.ReactNode; className?: string }): JSX.Element`, wraps text in the accent gradient with a moving background-position animation. Consumed by Task 3 (landing hero headline).

- [x] **Step 1: Write the failing tests**

```tsx
// src/components/magicui/shimmer-button.test.tsx
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ShimmerButton } from "./shimmer-button";

describe("ShimmerButton", () => {
  it("renders children and forwards click handler", async () => {
    const onClick = vi.fn();
    render(<ShimmerButton onClick={onClick}>Get started</ShimmerButton>);
    await userEvent.click(screen.getByRole("button", { name: "Get started" }));
    expect(onClick).toHaveBeenCalledOnce();
  });

  it("forwards the disabled prop", () => {
    render(<ShimmerButton disabled>Get started</ShimmerButton>);
    expect(screen.getByRole("button", { name: "Get started" })).toBeDisabled();
  });
});
```

```tsx
// src/components/magicui/animated-gradient-text.test.tsx
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AnimatedGradientText } from "./animated-gradient-text";

describe("AnimatedGradientText", () => {
  it("renders its children as text content", () => {
    render(<AnimatedGradientText>Study smarter</AnimatedGradientText>);
    expect(screen.getByText("Study smarter")).toBeInTheDocument();
  });
});
```

- [x] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/components/magicui/shimmer-button.test.tsx src/components/magicui/animated-gradient-text.test.tsx`
Expected: FAIL — both modules missing

- [x] **Step 3: Implement**

```tsx
// src/components/magicui/shimmer-button.tsx
"use client";

import { cn } from "@/lib/utils";
import type { ComponentProps } from "react";

export function ShimmerButton({ className, children, ...props }: ComponentProps<"button">) {
  return (
    <button
      {...props}
      className={cn(
        "group relative inline-flex items-center justify-center overflow-hidden rounded-full px-6 py-3",
        "font-medium text-white shadow-lg transition-transform hover:scale-[1.02] active:scale-[0.98]",
        "bg-[linear-gradient(90deg,var(--color-accent-from),var(--color-accent-to))]",
        "disabled:pointer-events-none disabled:opacity-50",
        className,
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "absolute inset-0 -translate-x-full bg-[linear-gradient(110deg,transparent,rgba(255,255,255,0.35),transparent)]",
          "group-hover:animate-[shimmer_1.2s_ease-in-out]",
        )}
      />
      <span className="relative">{children}</span>
    </button>
  );
}
```

```tsx
// src/components/magicui/animated-gradient-text.tsx
import { cn } from "@/lib/utils";
import type { ReactNode } from "react";

export function AnimatedGradientText({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "bg-[linear-gradient(90deg,var(--color-accent-from),var(--color-accent-to),var(--color-accent-from))]",
        "bg-[length:200%_auto] bg-clip-text text-transparent",
        "animate-[gradient-move_4s_linear_infinite]",
        className,
      )}
    >
      {children}
    </span>
  );
}
```

Add the two keyframe animations referenced above to `src/app/globals.css` (append near the existing `@theme inline` block, don't remove anything):

```css
@keyframes shimmer {
  100% {
    transform: translateX(100%);
  }
}

@keyframes gradient-move {
  to {
    background-position: 200% center;
  }
}
```

- [x] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/components/magicui/shimmer-button.test.tsx src/components/magicui/animated-gradient-text.test.tsx`
Expected: PASS (3 tests)

- [x] **Step 5: Run the full suite and build**

Run: `npm test && npm run build`
Expected: all tests pass, build succeeds.

- [x] **Step 6: Commit**

```bash
git add src/components/magicui/shimmer-button.tsx src/components/magicui/animated-gradient-text.tsx src/components/magicui/shimmer-button.test.tsx src/components/magicui/animated-gradient-text.test.tsx src/app/globals.css
git commit -m "feat: add Magic UI ShimmerButton and AnimatedGradientText"
```

---

### Task 3: Marketing route group and landing page

**Files:**
- Create: `src/app/(marketing)/layout.tsx`
- Create: `src/app/(marketing)/page.tsx`
- Create: `src/components/marketing/marketing-nav.tsx`
- Create: `src/components/marketing/marketing-nav.test.tsx`
- Modify: `src/app/page.tsx`

**Interfaces:**
- Consumes: `Spotlight` (Task 1), `ShimmerButton` and `AnimatedGradientText` (Task 2), `ThemeToggle` (existing, `src/components/theme-toggle.tsx`).
- Produces: `/(marketing)/page.tsx` renders at route `/` for unauthenticated visitors. `MarketingNav` — `function MarketingNav(): JSX.Element`, top nav with logo, sign-in/sign-up links, theme toggle. Consumed only by `(marketing)/layout.tsx`.

- [x] **Step 1: Write the failing test**

```tsx
// src/components/marketing/marketing-nav.test.tsx
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MarketingNav } from "./marketing-nav";

describe("MarketingNav", () => {
  it("links to sign-in and sign-up", () => {
    render(<MarketingNav />);
    expect(screen.getByRole("link", { name: /log in/i })).toHaveAttribute("href", "/sign-in");
    expect(screen.getByRole("link", { name: /sign up/i })).toHaveAttribute("href", "/sign-up");
  });

  it("renders the Studify wordmark linking home", () => {
    render(<MarketingNav />);
    expect(screen.getByRole("link", { name: "Studify" })).toHaveAttribute("href", "/");
  });
});
```

- [x] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/components/marketing/marketing-nav.test.tsx`
Expected: FAIL — module not found

- [x] **Step 3: Implement**

```tsx
// src/components/marketing/marketing-nav.tsx
import Link from "next/link";
import { ThemeToggle } from "@/components/theme-toggle";
import { AnimatedGradientText } from "@/components/magicui/animated-gradient-text";

export function MarketingNav() {
  return (
    <header className="mx-auto flex w-full max-w-6xl items-center justify-between px-6 py-6">
      <Link href="/" className="text-lg font-semibold">
        <AnimatedGradientText>Studify</AnimatedGradientText>
      </Link>
      <nav className="flex items-center gap-4">
        <ThemeToggle />
        <Link href="/sign-in" className="text-sm font-medium hover:underline">
          Log in
        </Link>
        <Link
          href="/sign-up"
          className="rounded-full border px-4 py-2 text-sm font-medium hover:bg-accent"
        >
          Sign up
        </Link>
      </nav>
    </header>
  );
}
```

```tsx
// src/app/(marketing)/layout.tsx
export default function MarketingLayout({ children }: { children: React.ReactNode }) {
  return <div className="relative min-h-screen overflow-hidden">{children}</div>;
}
```

```tsx
// src/app/(marketing)/page.tsx
import { Spotlight } from "@/components/aceternity/spotlight";
import { AnimatedGradientText } from "@/components/magicui/animated-gradient-text";
import { ShimmerButton } from "@/components/magicui/shimmer-button";
import { MarketingNav } from "@/components/marketing/marketing-nav";
import Link from "next/link";

const FEATURES = [
  { title: "AI-grounded chat", body: "Ask questions over your own notes and get cited, sourced answers." },
  { title: "Instant summaries", body: "One-click summaries of long documents, exportable to PDF or CSV." },
  { title: "Adaptive quizzes", body: "MCQ and short-answer quizzes generated from what you've uploaded." },
  { title: "Study analytics", body: "Track your streak, activity, and get an AI study coach's take on your progress." },
];

export default function MarketingPage() {
  return (
    <>
      <Spotlight className="left-1/2 top-[-10rem] -translate-x-1/2" />
      <MarketingNav />
      <main className="mx-auto flex max-w-4xl flex-col items-center px-6 pb-32 pt-24 text-center">
        <h1 className="text-5xl font-bold tracking-tight sm:text-6xl">
          Study smarter with{" "}
          <AnimatedGradientText>your own notes, powered by AI</AnimatedGradientText>
        </h1>
        <p className="mt-6 max-w-2xl text-lg text-muted-foreground">
          Studify turns the notes you already have into grounded answers, summaries, and quizzes —
          so you spend your time studying, not organizing.
        </p>
        <Link href="/sign-up" className="mt-10">
          <ShimmerButton>Get started for free</ShimmerButton>
        </Link>
        <div className="mt-24 grid w-full grid-cols-1 gap-6 sm:grid-cols-2">
          {FEATURES.map((feature) => (
            <div
              key={feature.title}
              className="rounded-2xl border bg-card p-6 text-left shadow-sm"
            >
              <h2 className="font-semibold">{feature.title}</h2>
              <p className="mt-2 text-sm text-muted-foreground">{feature.body}</p>
            </div>
          ))}
        </div>
      </main>
    </>
  );
}
```

Modify root `src/app/page.tsx` so unauthenticated visitors see the marketing page instead of being force-redirected to `/sign-in`:

```tsx
// src/app/page.tsx
import { auth } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";
import MarketingPage from "./(marketing)/page";

export default async function Home() {
  const { userId } = await auth();
  if (userId) {
    redirect("/dashboard");
  }
  return <MarketingPage />;
}
```

Note: with this change, `src/app/(marketing)/page.tsx` is reachable directly only via the re-export above (Next.js route groups don't add a `/` segment, so `(marketing)/page.tsx` would itself resolve to `/` and collide with the root `page.tsx`). To avoid the collision, delete the route-group `page.tsx` file after confirming the import above works, keeping the marketing UI as a plain component re-exported from root — rename `src/app/(marketing)/page.tsx` to `src/components/marketing/marketing-page.tsx` (a component, not a route file) and keep `src/app/(marketing)/layout.tsx` only if another marketing route (e.g. `/pricing`) is added later; otherwise delete the now-empty `(marketing)` route group entirely and import `MarketingPage` from its new component path in `src/app/page.tsx`.

- [x] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/components/marketing/marketing-nav.test.tsx`
Expected: PASS (2 tests)

- [x] **Step 5: Manual verification**

Run: `npm run dev`, visit `/` signed out — confirm the hero, spotlight glow, gradient headline, feature grid, and shimmer CTA render, and that "Log in"/"Sign up" links go to Clerk's screens. Toggle theme and confirm the spotlight/gradient still read correctly in light mode.

- [x] **Step 6: Run the full suite and build**

Run: `npm test && npm run build`
Expected: all tests pass, build succeeds, no route collision error on `/`.

- [x] **Step 7: Commit**

```bash
git add src/app/page.tsx src/components/marketing src/app/\(marketing\)
git commit -m "feat: add Bold & Premium marketing landing page"
```

---

### Task 4: WebGL scroll-driven 3D hero object

> **Amendment (2026-07-16):** the code below is the *original* first pass and stayed accurate through Task 5. Since then, the scene has evolved substantially (the sphere became a jellyfish with orbiting feature cards, then the jellyfish's material/lighting/performance were reworked again) — the current, accurate description of `scroll-hero-scene.tsx` lives in **Task 12** below. Read Task 12 for what's actually in the file today; treat this task's code samples as historical context for *why* the file looks the way it does, not as its current state.

**Files:**
- Create: `src/components/marketing/scroll-hero-scene.tsx`
- Create: `src/components/marketing/scroll-hero-scene.test.tsx`
- Modify: `src/app/(marketing)/page.tsx` (mount the scene behind the hero copy, from Task 3)
- Modify: `package.json` (new dependencies)

**Interfaces:**
- Consumes: nothing from earlier tasks (self-contained visual layer).
- Produces: `ScrollHeroScene` — `function ScrollHeroScene(): JSX.Element`, a client component that (1) shows a lightweight wireframe/loading placeholder until the R3F canvas + `Environment` assets finish loading (matching the reference's "wireframe → fully lit object" load-in), (2) tilts the object toward the pointer via `onPointerMove` (cursor-reactive, like the reference's mouse-follow), and (3) drives rotation from scroll progress via `framer-motion`'s `useScroll`/`useTransform` (already a dependency — no GSAP ScrollTrigger needed). Consumed by `(marketing)/page.tsx` as an absolutely-positioned background layer behind the hero content.

- [x] **Step 1: Install Three.js/React Three Fiber**

Run: `npm install three @react-three/fiber @react-three/drei`
Run: `npm install -D @types/three`

- [x] **Step 2: Write the failing test**

`@react-three/fiber`'s `<Canvas>` requires a WebGL context, which jsdom doesn't provide — so this component is tested the same way `ActivityChart` was in Phase 6 (no dedicated behavioral test for the 3D rendering itself), but its scroll-progress mapping logic is pure and testable in isolation. Extract it as an exported pure function first:

```tsx
// src/components/marketing/scroll-hero-scene.test.tsx
import { describe, expect, it } from "vitest";
import { scrollProgressToRotation } from "./scroll-hero-scene";

describe("scrollProgressToRotation", () => {
  it("maps scroll progress 0 to 0 radians", () => {
    expect(scrollProgressToRotation(0)).toBe(0);
  });

  it("maps scroll progress 1 to a full 2*PI rotation", () => {
    expect(scrollProgressToRotation(1)).toBeCloseTo(Math.PI * 2);
  });

  it("maps scroll progress 0.5 to a half rotation", () => {
    expect(scrollProgressToRotation(0.5)).toBeCloseTo(Math.PI);
  });
});
```

- [x] **Step 3: Run test to verify it fails**

Run: `npx vitest run src/components/marketing/scroll-hero-scene.test.tsx`
Expected: FAIL — module not found

- [x] **Step 4: Implement**

```tsx
// src/components/marketing/scroll-hero-scene.tsx
"use client";

import { Canvas, useFrame } from "@react-three/fiber";
import { Environment, MeshDistortMaterial, Sphere } from "@react-three/drei";
import { useScroll, useTransform } from "framer-motion";
import { Suspense, useRef, useState } from "react";
import type { Mesh } from "three";

export function scrollProgressToRotation(progress: number): number {
  return progress * Math.PI * 2;
}

/** Wireframe placeholder shown while the lit scene (materials/HDRI) is still loading. */
function LoadingPlaceholder() {
  return (
    <mesh rotation={[0.4, 0.6, 0]}>
      <icosahedronGeometry args={[1.4, 1]} />
      <meshBasicMaterial color="#f97316" wireframe />
    </mesh>
  );
}

function RotatingBlob({
  scrollYProgress,
  pointer,
}: {
  scrollYProgress: import("framer-motion").MotionValue<number>;
  pointer: { x: number; y: number };
}) {
  const meshRef = useRef<Mesh>(null);
  const rotation = useTransform(scrollYProgress, [0, 1], [0, scrollProgressToRotation(1)]);

  useFrame((_, delta) => {
    if (!meshRef.current) return;
    meshRef.current.rotation.y = rotation.get();
    meshRef.current.rotation.x = rotation.get() * 0.3;
    // Cursor-reactive tilt: ease current tilt toward pointer position each frame.
    const targetTiltX = pointer.y * 0.4;
    const targetTiltZ = -pointer.x * 0.4;
    meshRef.current.rotation.x += (targetTiltX - meshRef.current.rotation.x) * Math.min(delta * 4, 1);
    meshRef.current.rotation.z += (targetTiltZ - meshRef.current.rotation.z) * Math.min(delta * 4, 1);
  });

  return (
    <Sphere ref={meshRef} args={[1.4, 64, 64]}>
      <MeshDistortMaterial
        color="#f97316"
        emissive="#ec4899"
        emissiveIntensity={0.4}
        distort={0.35}
        speed={1.5}
        roughness={0.15}
        metalness={0.6}
      />
    </Sphere>
  );
}

export function ScrollHeroScene() {
  const { scrollYProgress } = useScroll();
  const [pointer, setPointer] = useState({ x: 0, y: 0 });

  return (
    <div
      aria-hidden="true"
      className="absolute inset-0 -z-10"
      onPointerMove={(e) => {
        const x = (e.clientX / window.innerWidth) * 2 - 1;
        const y = (e.clientY / window.innerHeight) * 2 - 1;
        setPointer({ x, y });
      }}
    >
      <Canvas camera={{ position: [0, 0, 4] }}>
        <ambientLight intensity={0.6} />
        <pointLight position={[5, 5, 5]} intensity={1.2} color="#f97316" />
        <pointLight position={[-5, -3, 2]} intensity={0.8} color="#ec4899" />
        <Suspense fallback={<LoadingPlaceholder />}>
          <RotatingBlob scrollYProgress={scrollYProgress} pointer={pointer} />
          <Environment preset="city" />
        </Suspense>
      </Canvas>
    </div>
  );
}
```

Note on the reference screenshots: the wireframe → lit-object load-in is handled by the `<Suspense fallback={<LoadingPlaceholder />}>` boundary above — R3F suspends `RotatingBlob`+`Environment` until the HDRI environment map and material finish loading, showing the cheap wireframe icosahedron in the meantime, then swaps to the fully-lit distorted sphere. The container is no longer `pointer-events-none` since it now listens for `onPointerMove` to drive the cursor-tilt effect — this is safe because the div has no visible hit-testable content of its own (the canvas paints but doesn't intercept clicks meant for hero text sitting in normal document flow above it in stacking order via `-z-10`).

Mount it in `src/app/(marketing)/page.tsx` (from Task 3), inside the top-level fragment, above `<MarketingNav />`:

```tsx
<ScrollHeroScene />
```

(import `{ ScrollHeroScene } from "@/components/marketing/scroll-hero-scene"` at the top of that file.)

- [x] **Step 5: Run test to verify it passes**

Run: `npx vitest run src/components/marketing/scroll-hero-scene.test.tsx`
Expected: PASS (3 tests)

- [x] **Step 6: Reduced-motion / no-WebGL fallback using an AI-generated video**

Some visitors have `prefers-reduced-motion: reduce` set, or land on a device where WebGL init is slow/unsupported — for them, mounting the full R3F canvas is wasted cost and potentially motion-sickness-inducing. Generate a short looping video of the same hero object animating (via the Higgsfield MCP, `veo3_1_lite`, image-to-video from the same still used in Step 4's reference art) and use it as a `<video>` fallback:

```bash
curl -o public/hero-blob-fallback.mp4 "https://d8j0ntlcm91z4.cloudfront.net/user_3GXAusHohjgvI3xLQNDgaHHVZFa/hf_20260716_103707_4d5aca1d-6910-461c-bcb0-7606a47e5b2e.mp4"
```

```tsx
// add to src/components/marketing/scroll-hero-scene.tsx, above the ScrollHeroScene export
function ReducedMotionFallback() {
  return (
    <video
      aria-hidden="true"
      autoPlay
      loop
      muted
      playsInline
      className="absolute inset-0 -z-10 h-full w-full object-cover opacity-60"
    >
      <source src="/hero-blob-fallback.mp4" type="video/mp4" />
    </video>
  );
}
```

```tsx
// replace the ScrollHeroScene export to branch on the media query
export function ScrollHeroScene() {
  const { scrollYProgress } = useScroll();
  const [pointer, setPointer] = useState({ x: 0, y: 0 });
  const prefersReducedMotion = useReducedMotion(); // from "framer-motion"

  if (prefersReducedMotion) {
    return <ReducedMotionFallback />;
  }

  return (
    <div
      aria-hidden="true"
      className="absolute inset-0 -z-10"
      onPointerMove={(e) => {
        const x = (e.clientX / window.innerWidth) * 2 - 1;
        const y = (e.clientY / window.innerHeight) * 2 - 1;
        setPointer({ x, y });
      }}
    >
      <Canvas camera={{ position: [0, 0, 4] }}>
        <ambientLight intensity={0.6} />
        <pointLight position={[5, 5, 5]} intensity={1.2} color="#f97316" />
        <pointLight position={[-5, -3, 2]} intensity={0.8} color="#ec4899" />
        <Suspense fallback={<LoadingPlaceholder />}>
          <RotatingBlob scrollYProgress={scrollYProgress} pointer={pointer} />
          <Environment preset="city" />
        </Suspense>
      </Canvas>
    </div>
  );
}
```

Add `useReducedMotion` to the `framer-motion` import at the top of the file.

- [x] **Step 7: Manual verification**

Run: `npm run dev`, visit `/` signed out, scroll the page and confirm the 3D blob rotates in sync with scroll position (scroll-linked, not autoplaying independently of scroll — reload at different scroll positions and confirm the rotation matches where you are on the page, not just time elapsed) and tilts toward the cursor. Confirm it renders behind the hero text/CTA (`-z-10`). Check both dark and light mode — the emissive glow should read clearly on both. Then, in browser dev tools, emulate `prefers-reduced-motion: reduce` and confirm the video fallback plays instead of mounting the canvas.

- [x] **Step 8: Run the full suite and build**

Run: `npm test && npm run build`
Expected: all tests pass, build succeeds. If `@react-three/fiber`/`three` add meaningful bundle weight to the marketing route, confirm via `npm run build` output that this stays scoped to `(marketing)` and isn't pulled into the dashboard bundle (it shouldn't be, since dashboard pages never import this component).

- [x] **Step 9: Commit**

```bash
git add package.json package-lock.json src/components/marketing/scroll-hero-scene.tsx src/components/marketing/scroll-hero-scene.test.tsx src/app/\(marketing\) public/hero-blob-fallback.mp4
git commit -m "feat: add WebGL scroll-driven 3D hero object with reduced-motion video fallback"
```

---

### Task 5: Scroll storytelling — staggered feature reveals and blob burst

**Files:**
- Modify: `src/components/marketing/marketing-page.tsx`
- Modify: `src/components/marketing/scroll-hero-scene.tsx`
- Modify: `src/components/marketing/scroll-hero-scene.test.tsx`

**Interfaces:**
- Consumes: `ScrollHeroScene` (Task 4), `FEATURES` array already in `marketing-page.tsx` (Task 3).
- Produces: `scrollProgressToBurstScale` — `function scrollProgressToBurstScale(progress: number): number`, a new pure exported function alongside the existing `scrollProgressToRotation`, mapping scroll progress to a pulsing scale multiplier so the blob visibly "bursts" (scales up sharply then settles) at fixed points along the scroll. Also produces an internal mount-intro camera animation inside `ScrollHeroScene` (no new exported interface — it's a `useEffect`/`useFrame`-driven one-shot animation, not a reusable component). The feature-card stagger reveal is internal JSX using `framer-motion`'s `motion.div`/`whileInView`, not a new component either.

User feedback driving this task (verbatim intent):
1. The hero scroll distance felt too short.
2. The feature cards should animate in one at a time as the user scrolls to them, with a springy/bouncy entrance (like a ball on a spring).
3. The blob itself should visibly react/animate at points during the scroll (e.g. a burst), not just rotate steadily.
4. On page load, the camera should feel like it's arriving "from above" — an upward/aerial view that eases down into the resting hero shot as the page finishes rendering, with the blob's wireframe "architecture" briefly visible during that descent (extending Task 4's existing `Suspense`/`LoadingPlaceholder` load-in, not replacing it) before everything settles into its final rendered state.

- [x] **Step 1: Write the failing test for the new pure function**

```tsx
// add to src/components/marketing/scroll-hero-scene.test.tsx
import { scrollProgressToBurstScale } from "./scroll-hero-scene";

describe("scrollProgressToBurstScale", () => {
  it("returns the resting scale (1) at progress 0", () => {
    expect(scrollProgressToBurstScale(0)).toBeCloseTo(1);
  });

  it("spikes above the resting scale near a burst point (progress 0.33)", () => {
    expect(scrollProgressToBurstScale(0.33)).toBeGreaterThan(1.15);
  });

  it("returns to the resting scale between burst points (progress 0.5)", () => {
    expect(scrollProgressToBurstScale(0.5)).toBeCloseTo(1, 1);
  });

  it("spikes again near the second burst point (progress 0.66)", () => {
    expect(scrollProgressToBurstScale(0.66)).toBeGreaterThan(1.15);
  });
});
```

- [x] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/components/marketing/scroll-hero-scene.test.tsx`
Expected: FAIL — `scrollProgressToBurstScale` not exported

- [x] **Step 3: Implement the burst-scale function and wire it into the blob**

```tsx
// add to src/components/marketing/scroll-hero-scene.tsx, alongside scrollProgressToRotation

const BURST_POINTS = [0.33, 0.66];
const BURST_WIDTH = 0.06;
const BURST_PEAK = 1.35;

export function scrollProgressToBurstScale(progress: number): number {
  let scale = 1;
  for (const point of BURST_POINTS) {
    const distance = Math.abs(progress - point);
    if (distance < BURST_WIDTH) {
      const falloff = 1 - distance / BURST_WIDTH;
      scale = Math.max(scale, 1 + (BURST_PEAK - 1) * falloff);
    }
  }
  return scale;
}
```

Wire it into `RotatingBlob`'s `useFrame` (the mesh scale, in addition to the existing rotation/tilt logic already there from Task 4):

```tsx
const burstScale = useTransform(scrollYProgress, (v) => scrollProgressToBurstScale(v));

useFrame(() => {
  if (!meshRef.current) return;
  meshRef.current.rotation.y = rotation.get();
  meshRef.current.rotation.x = rotation.get() * 0.3;
  const targetTiltX = pointer.y * 0.4;
  const targetTiltZ = -pointer.x * 0.4;
  meshRef.current.rotation.x += (targetTiltX - meshRef.current.rotation.x) * Math.min(delta * 4, 1);
  meshRef.current.rotation.z += (targetTiltZ - meshRef.current.rotation.z) * Math.min(delta * 4, 1);
  const scale = burstScale.get();
  meshRef.current.scale.setScalar(scale);
});
```

(Read the current file first — `useFrame` already has a `delta` param and the rotation/tilt lines from Task 4; add the burst-scale lines to the existing callback rather than replacing it wholesale.)

- [x] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/components/marketing/scroll-hero-scene.test.tsx`
Expected: PASS (7 tests: 3 existing rotation tests + 4 new burst-scale tests)

- [x] **Step 5: Extend scroll length and add staggered spring reveals for feature cards**

Read the current `src/components/marketing/marketing-page.tsx` first (from Task 3) to see the exact current hero/feature-grid markup before editing. Increase the vertical scroll room so the hero + burst animation has space to play out, and replace the static feature-grid `<div>` map with a `framer-motion` staggered, spring-entrance reveal:

```tsx
// marketing-page.tsx — add near the top
import { motion } from "framer-motion";

// increase scroll room: wrap hero content in a taller section so scroll progress
// (used by ScrollHeroScene) has more distance to animate across
<main className="mx-auto flex min-h-[220vh] max-w-4xl flex-col items-center px-6 pb-32 pt-24 text-center">
  {/* ...existing h1/p/SignUpButton unchanged... */}
  <div className="mt-24 grid w-full grid-cols-1 gap-6 sm:grid-cols-2">
    {FEATURES.map((feature, index) => (
      <motion.div
        key={feature.title}
        initial={{ opacity: 0, y: 60, scale: 0.85 }}
        whileInView={{ opacity: 1, y: 0, scale: 1 }}
        viewport={{ once: true, amount: 0.4 }}
        transition={{ type: "spring", stiffness: 260, damping: 20, delay: index * 0.12 }}
        className="rounded-2xl border bg-card p-6 text-left shadow-sm"
      >
        <h2 className="font-semibold">{feature.title}</h2>
        <p className="mt-2 text-sm text-muted-foreground">{feature.body}</p>
      </motion.div>
    ))}
  </div>
</main>
```

The `whileInView`/`viewport={{ once: true }}` pattern means each card animates in with a spring "pop" (matching the requested "ball on a spring" feel) the first time it scrolls into view, staggered by `index * 0.12`s so they arrive one-by-one rather than all at once. `min-h-[220vh]` (adjust value as needed after a manual check) gives `ScrollHeroScene`'s `useScroll()` (which tracks whole-document scroll by default) enough distance to spread the rotation/tilt/burst animation across, instead of finishing in the first short viewport of scrolling.

- [x] **Step 6: Add the mount-intro camera descent**

Read the current `RotatingBlob`/`ScrollHeroScene` implementation first (from Task 4 + the theme-color fix already applied) so the camera/mesh refs and existing `useFrame` are visible before editing. Add a one-shot intro animation that runs once on mount: the camera starts elevated and pulled back (an "upward/aerial" vantage point looking down at the blob) and eases down into its resting position over ~1.8 seconds, independent of scroll or pointer state.

```tsx
// add near the top of scroll-hero-scene.tsx, alongside the other imports
import { useThree } from "@react-three/fiber";

// add inside the Canvas's children, as a sibling of RotatingBlob — a small
// component so it can call useThree/useFrame in the R3F render tree
function IntroCameraDescent() {
  const { camera } = useThree();
  const startTime = useRef<number | null>(null);
  const START_POSITION: [number, number, number] = [0, 6, 9];
  const REST_POSITION: [number, number, number] = [0, 0, 4];
  const DURATION_MS = 1800;

  useFrame((state) => {
    if (startTime.current === null) {
      startTime.current = state.clock.elapsedTime * 1000;
      camera.position.set(...START_POSITION);
    }
    const elapsed = state.clock.elapsedTime * 1000 - startTime.current;
    const t = Math.min(elapsed / DURATION_MS, 1);
    // ease-out cubic: fast descent that settles smoothly, not linear
    const eased = 1 - Math.pow(1 - t, 3);
    camera.position.set(
      START_POSITION[0] + (REST_POSITION[0] - START_POSITION[0]) * eased,
      START_POSITION[1] + (REST_POSITION[1] - START_POSITION[1]) * eased,
      START_POSITION[2] + (REST_POSITION[2] - START_POSITION[2]) * eased,
    );
    camera.lookAt(0, 0, 0);
  });

  return null;
}
```

Mount it inside the existing `<Canvas>` block, as a sibling to the `<Suspense>` boundary (so the camera descent runs immediately, not gated behind the same asset-loading suspense as the blob material/environment — this way the wireframe `LoadingPlaceholder` from Task 4 is what's visible "arriving" during the descent, matching the requested behavior of seeing the blob's wireframe architecture briefly during the approach before the fully-lit version takes over):

```tsx
<Canvas camera={{ position: [0, 6, 9] }}>
  <IntroCameraDescent />
  <ambientLight intensity={0.6} />
  {/* ...existing lights... */}
  <Suspense fallback={<LoadingPlaceholder />}>
    <RotatingBlob scrollYProgress={scrollYProgress} pointer={pointer} />
    <Environment preset="city" />
  </Suspense>
</Canvas>
```

Note the `camera={{ position: [0, 6, 9] }}` prop on `Canvas` is updated to match `START_POSITION` so there's no single-frame pop before `IntroCameraDescent`'s first `useFrame` call takes over.

This is a one-shot mount animation, not tied to scroll or reduced-motion — but respect `prefers-reduced-motion` here too: skip `IntroCameraDescent` entirely (mount the camera directly at `REST_POSITION`) when `useReducedMotion()` is true, consistent with the existing reduced-motion branch already in `ScrollHeroScene` from Task 4.

No dedicated test for `IntroCameraDescent` — like `RotatingBlob`, it's WebGL-frame-driven with no jsdom-testable pure logic beyond the easing math, which is a trivial inline cubic and not worth extracting into its own exported function for this task (unlike `scrollProgressToRotation`/`scrollProgressToBurstScale`, which map a single scroll input to an output and are natural pure-function candidates).

- [x] **Step 7: Manual verification**

Run: `npm run dev`, visit `/` signed out (hard-refresh to see the intro fresh each time). Confirm: on load, the camera starts from a higher/further-back angle looking down at the blob, and smoothly eases down into the normal hero framing over roughly 2 seconds; during that descent the blob's wireframe placeholder is what's visible (not a flash of unstyled content); once settled, normal scroll-linked rotation/tilt/burst behavior takes over exactly as before. Then also confirm the rest of Task 5: scrolling takes noticeably longer/more distance before reaching the bottom of the hero section; the blob visibly pulses/"bursts" at roughly 1/3 and 2/3 of the way through that scroll distance; the feature cards each pop in with a springy bounce as scrolled into view, staggered after their predecessor. Finally, emulate `prefers-reduced-motion: reduce` and confirm the camera mounts directly at rest position with no descent animation (on top of the existing Task 4 video-fallback behavior for that same media query).

- [x] **Step 8: Run the full suite and build**

Run: `npm test && npm run build`
Expected: all tests pass, build succeeds.

- [x] **Step 9: Commit**

```bash
git add src/components/marketing/marketing-page.tsx src/components/marketing/scroll-hero-scene.tsx src/components/marketing/scroll-hero-scene.test.tsx
git commit -m "feat: add staggered spring feature-card reveals, scroll-triggered blob burst, and mount-intro camera descent"
```

---

### Task 6: Animated wave theme transition with toggle lock

**Files:**
- Modify: `src/components/theme-toggle.tsx`
- Modify: `src/components/theme-toggle.test.tsx`
- Modify: `src/app/globals.css`

**Interfaces:**
- Consumes: `useTheme()` from `next-themes` (already used by `ThemeToggle`).
- Produces: no new exported component — `ThemeToggle` keeps its existing signature (`function ThemeToggle(): JSX.Element`, no props) but its internal click handler changes behavior and it gains an internal `isTransitioning` state that disables the button mid-animation.

User feedback driving this task (verbatim intent): clicking the dark/light toggle should not instantly swap colors — instead a wave-like animation should gradually transition the whole app's colors, radiating from the click point, and the toggle should be disabled (can't be clicked again) for the duration of that animation so the app can't get stuck in an inconsistent state from rapid re-toggling.

This is implemented via the browser's View Transitions API (`document.startViewTransition`), which is supported in Chromium/Edge/Safari and gracefully degrades to an instant (non-animated) toggle in browsers without it — never breaking the toggle, only skipping the animation.

- [x] **Step 1: Write the failing test**

```tsx
// add to src/components/theme-toggle.test.tsx — read the existing file first
// to see current test setup/imports, then add these cases without removing
// the existing "toggles theme on click" test.
it("disables the button while a view transition is in progress, then re-enables it", async () => {
  let resolveTransition: () => void = () => {};
  const finished = new Promise<void>((resolve) => {
    resolveTransition = resolve;
  });
  const startViewTransition = vi.fn().mockReturnValue({ finished });
  // @ts-expect-error - jsdom doesn't define this; we're polyfilling it for the test
  document.startViewTransition = startViewTransition;

  render(<ThemeToggle />);
  const button = screen.getByRole("button");

  await userEvent.click(button);
  expect(startViewTransition).toHaveBeenCalledTimes(1);
  expect(button).toBeDisabled();

  resolveTransition();
  await waitFor(() => expect(button).not.toBeDisabled());

  // @ts-expect-error - cleanup the polyfill
  delete document.startViewTransition;
});

it("falls back to an instant toggle when the View Transitions API is unavailable", async () => {
  // @ts-expect-error - ensure it's absent for this case
  delete document.startViewTransition;
  render(<ThemeToggle />);
  const button = screen.getByRole("button");
  await userEvent.click(button);
  expect(button).not.toBeDisabled();
});
```

(Add `waitFor` to the existing `@testing-library/react` import if not already imported in this test file.)

- [x] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/components/theme-toggle.test.tsx`
Expected: FAIL — button is not disabled after click (current implementation toggles instantly with no transition/lock)

- [x] **Step 3: Implement**

Read the current `src/components/theme-toggle.tsx` first to preserve its existing icon/button markup, then wrap the toggle logic:

```tsx
"use client";

import { useState } from "react";
import { useTheme } from "next-themes";
import { Button } from "@/components/ui/button";
import { Moon, Sun } from "lucide-react";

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
    // @ts-expect-error - startViewTransition is not yet in all lib.dom.d.ts versions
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
      <Sun className="dark:hidden" />
      <Moon className="hidden dark:block" />
    </Button>
  );
}
```

Add the wave keyframe/pseudo-element rules to `src/app/globals.css` (append, don't remove anything existing):

```css
@keyframes theme-wave-reveal {
  from {
    clip-path: circle(0 at var(--theme-wave-x, 50%) var(--theme-wave-y, 50%));
  }
  to {
    clip-path: circle(var(--theme-wave-radius, 150%) at var(--theme-wave-x, 50%) var(--theme-wave-y, 50%));
  }
}

::view-transition-new(root) {
  animation: theme-wave-reveal 0.6s ease-in-out;
}

::view-transition-old(root) {
  animation: none;
}
```

This makes the *incoming* theme's snapshot reveal itself as a circle expanding from the click point (the "wave"), while the outgoing snapshot stays static underneath — the standard View Transitions circular-reveal pattern, driven by the click coordinates set as CSS custom properties.

- [x] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/components/theme-toggle.test.tsx`
Expected: PASS

- [x] **Step 5: Manual verification**

Run: `npm run dev` in a Chromium-based browser (View Transitions API support). Click the theme toggle from various positions in the header/nav and confirm a circular wave, centered on the click point, sweeps across the page revealing the new theme, and that clicking the toggle again mid-animation does nothing (button is visibly disabled) until the wave finishes. Also spot-check in a browser without View Transitions support (or by deleting `document.startViewTransition` via devtools) that the toggle still works, just instantly.

- [x] **Step 6: Run the full suite and build**

Run: `npm test && npm run build`
Expected: all tests pass, build succeeds.

- [x] **Step 7: Commit**

```bash
git add src/components/theme-toggle.tsx src/components/theme-toggle.test.tsx src/app/globals.css
git commit -m "feat: add wave-style animated theme transition with toggle lock"
```

---

### Task 7: Cursor-tracking robot mascot on the landing page

> **Amendment (2026-07-16):** `RobotMascot` shipped and worked as described here. **Task 13** below removes it entirely, replacing the cursor interaction with a cursor-reactive jellyfish swarm in the 3D scene itself. If Task 13 has already run, `robot-mascot.tsx`/`robot-mascot.test.tsx` no longer exist and the mount line in `marketing-page.tsx` is gone — this task's content is kept for history, not as a description of current code.

**Files:**
- Create: `src/components/marketing/robot-mascot.tsx`
- Create: `src/components/marketing/robot-mascot.test.tsx`
- Modify: `src/components/marketing/marketing-page.tsx`
- Modify: `src/app/(dashboard)/layout.tsx` (translucent light-mode background only — see Step 5)

**Interfaces:**
- Produces: `RobotMascot` — `function RobotMascot(): JSX.Element`, a client component rendering a simple robot face (CSS/SVG, not a 3D model — kept lightweight, distinct from the WebGL blob) whose eyes track the pointer position across the whole viewport.
- Also produces: `pointerToEyeOffset` — `function pointerToEyeOffset(pointerX: number, pointerY: number, eyeCenterX: number, eyeCenterY: number, maxOffset: number): { x: number; y: number }`, a pure exported function computing how far an eye pupil should shift toward the pointer, clamped to `maxOffset` so pupils don't leave their sockets — this is the one piece of real logic worth unit-testing (per this project's convention of extracting pure math out of animation components, same pattern as `scrollProgressToRotation`).

Design decision (per discussion with the user): placed on the marketing/landing page only, not the dashboard — the plan's restraint rule keeps heavy/attention-grabbing animation off the working dashboard pages (notes, chat, quiz-taking), and a moving robot face fits the "high-impact marketing surface" bucket, not the calmer in-app bucket.

- [x] **Step 1: Write the failing test for the pure function**

```tsx
// src/components/marketing/robot-mascot.test.tsx
import { describe, expect, it } from "vitest";
import { pointerToEyeOffset } from "./robot-mascot";

describe("pointerToEyeOffset", () => {
  it("returns zero offset when the pointer is exactly at the eye center", () => {
    expect(pointerToEyeOffset(100, 100, 100, 100, 6)).toEqual({ x: 0, y: 0 });
  });

  it("points toward the pointer when it's within the clamp radius", () => {
    const offset = pointerToEyeOffset(103, 100, 100, 100, 6);
    expect(offset.x).toBeCloseTo(3);
    expect(offset.y).toBeCloseTo(0);
  });

  it("clamps the offset to maxOffset when the pointer is far away", () => {
    const offset = pointerToEyeOffset(1000, 100, 100, 100, 6);
    expect(Math.hypot(offset.x, offset.y)).toBeCloseTo(6);
  });
});
```

- [x] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/components/marketing/robot-mascot.test.tsx`
Expected: FAIL — module not found

- [x] **Step 3: Implement**

```tsx
// src/components/marketing/robot-mascot.tsx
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
```

Mount `<RobotMascot />` in `src/components/marketing/marketing-page.tsx` (read the current file first — mount it as a sibling near the end of the returned fragment, alongside `ScrollHeroScene`, so it persists across the whole scrollable page via its `fixed` positioning).

- [x] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/components/marketing/robot-mascot.test.tsx`
Expected: PASS (3 tests)

- [x] **Step 5: Translucent light-mode dashboard background**

Read the current `src/app/(dashboard)/layout.tsx` first. Add a translucent/glass background treatment for light mode only (dark mode keeps its existing solid background — this is a light-mode-specific ask, not a dashboard-wide redesign, keeping with the restraint rule of not over-animating/over-styling the working dashboard):

```tsx
// src/app/(dashboard)/layout.tsx — add to the outermost wrapping div's className
className="flex min-h-screen bg-background/70 backdrop-blur-xl dark:bg-background"
```

(Merge this into whatever className the root div already has — don't replace unrelated existing classes, just add the light-mode translucency via `bg-background/70 backdrop-blur-xl` and explicitly opt dark mode back out to a solid `dark:bg-background` so dark mode is visually unchanged.)

- [x] **Step 6: Manual verification**

Run: `npm run dev`, visit `/` signed out. Confirm a small robot face appears fixed in a corner of the landing page, and its "pupils" shift subtly toward the mouse cursor as it moves anywhere on screen, clamped so they don't leave the eye sockets. Then sign in and visit `/dashboard` in light mode — confirm the background now has a subtle translucent/glass look (content behind is faintly blurred/visible through it) — and switch to dark mode to confirm it looks unchanged from before this task.

- [x] **Step 7: Run the full suite and build**

Run: `npm test && npm run build`
Expected: all tests pass, build succeeds.

- [x] **Step 8: Commit**

```bash
git add src/components/marketing/robot-mascot.tsx src/components/marketing/robot-mascot.test.tsx src/components/marketing/marketing-page.tsx src/app/\(dashboard\)/layout.tsx
git commit -m "feat: add cursor-tracking robot mascot to landing page and translucent light-mode dashboard background"
```

---

### Task 8: Auth screen polish (sign-in / sign-up)

**Files:**
- Create: `src/app/(auth)/layout.tsx`
- Modify: `src/app/(auth)/sign-in/[[...sign-in]]/page.tsx`
- Modify: `src/app/(auth)/sign-up/[[...sign-up]]/page.tsx`

**Interfaces:**
- Consumes: `Spotlight` (Task 1).

- [ ] **Step 1: Implement the shared auth layout**

```tsx
// src/app/(auth)/layout.tsx
import { Spotlight } from "@/components/aceternity/spotlight";
import Link from "next/link";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden px-4">
      <Spotlight className="left-1/2 top-[-15rem] -translate-x-1/2" />
      <Link href="/" className="absolute left-6 top-6 text-lg font-semibold">
        Studify
      </Link>
      {children}
    </div>
  );
}
```

- [ ] **Step 2: Update sign-in and sign-up pages to rely on the shared layout**

```tsx
// src/app/(auth)/sign-in/[[...sign-in]]/page.tsx
import { SignIn } from "@clerk/nextjs";

export default function SignInPage() {
  return <SignIn />;
}
```

```tsx
// src/app/(auth)/sign-up/[[...sign-up]]/page.tsx
import { SignUp } from "@clerk/nextjs";

export default function SignUpPage() {
  return <SignUp />;
}
```

(These pages already rendered just the Clerk widget centered in a flex container — that centering now lives in the shared `(auth)/layout.tsx`, so remove any now-duplicate wrapper `div`/flex classes from each page file.)

- [ ] **Step 3: Manual verification**

Run: `npm run dev`, visit `/sign-in` and `/sign-up` — confirm the spotlight glow renders behind Clerk's widget, the "Studify" wordmark links back to `/`, and both dark/light mode look correct.

- [ ] **Step 4: Run the full suite and build**

Run: `npm test && npm run build`
Expected: all tests pass, build succeeds.

- [ ] **Step 5: Commit**

```bash
git add src/app/\(auth\)
git commit -m "feat: add spotlight treatment to sign-in and sign-up screens"
```

---

### Task 9: Dashboard shell restrained visual pass

**Files:**
- Modify: `src/components/layout/sidebar.tsx`
- Modify: `src/app/(dashboard)/layout.tsx`
- Test: `src/components/layout/sidebar.test.tsx`

**Interfaces:**
- Produces: `Sidebar` gains active-route highlighting using `usePathname()` from `next/navigation`, keeping its existing exported signature (`function Sidebar(): JSX.Element`, no props).

- [ ] **Step 1: Write the failing test**

```tsx
// src/components/layout/sidebar.test.tsx
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Sidebar } from "./sidebar";

vi.mock("next/navigation", () => ({
  usePathname: () => "/notes",
}));

describe("Sidebar", () => {
  it("marks the link matching the current route as active", () => {
    render(<Sidebar />);
    expect(screen.getByRole("link", { name: "Notes" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Chat" })).not.toHaveAttribute("aria-current");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/components/layout/sidebar.test.tsx`
Expected: FAIL — no link has `aria-current`

- [ ] **Step 3: Implement**

Read the existing `src/components/layout/sidebar.tsx` first to preserve its current nav-item list and icons, then add active-state logic and the gradient wordmark:

```tsx
// src/components/layout/sidebar.tsx
"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { AnimatedGradientText } from "@/components/magicui/animated-gradient-text";
import {
  LayoutDashboard,
  FileText,
  MessageSquare,
  ScrollText,
  ListChecks,
  BarChart3,
} from "lucide-react";

const NAV_ITEMS = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { href: "/notes", label: "Notes", icon: FileText },
  { href: "/chat", label: "Chat", icon: MessageSquare },
  { href: "/summaries", label: "Summaries", icon: ScrollText },
  { href: "/quizzes", label: "Quizzes", icon: ListChecks },
  { href: "/analytics", label: "Analytics", icon: BarChart3 },
];

export function Sidebar() {
  const pathname = usePathname();

  return (
    <aside className="flex w-56 flex-col gap-1 border-r p-4">
      <Link href="/dashboard" className="mb-4 px-2 text-lg font-semibold">
        <AnimatedGradientText>Studify</AnimatedGradientText>
      </Link>
      {NAV_ITEMS.map(({ href, label, icon: Icon }) => {
        const isActive = pathname === href;
        return (
          <Link
            key={href}
            href={href}
            aria-current={isActive ? "page" : undefined}
            className={cn(
              "flex items-center gap-2 rounded-md px-3 py-2 text-sm font-medium transition-colors",
              isActive ? "bg-accent text-accent-foreground" : "hover:bg-accent/50",
            )}
          >
            <Icon className="h-4 w-4" />
            {label}
          </Link>
        );
      })}
    </aside>
  );
}
```

Keep this list of nav items in sync with whatever the current file has (icons/labels) — the exact `NAV_ITEMS` above matches the six sections confirmed present in `src/app/(dashboard)/`; do not add or remove sections, only add active-state + gradient wordmark.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/components/layout/sidebar.test.tsx`
Expected: PASS

- [ ] **Step 5: Manual verification**

Run: `npm run dev`, navigate between dashboard sections and confirm the current section is visibly highlighted, and the effect is subtle (background tint, not glow/motion) per the restraint rule.

- [ ] **Step 6: Run the full suite and build**

Run: `npm test && npm run build`
Expected: all tests pass, build succeeds.

- [ ] **Step 7: Commit**

```bash
git add src/components/layout/sidebar.tsx src/components/layout/sidebar.test.tsx
git commit -m "feat: add active-route highlighting and gradient wordmark to dashboard sidebar"
```

---

### Task 10: Animated streak counter on Analytics

**Files:**
- Create: `src/components/magicui/number-ticker.tsx`
- Create: `src/components/magicui/number-ticker.test.tsx`
- Modify: `src/components/analytics/stat-tile.tsx` (or wherever the streak stat is rendered — read `src/app/(dashboard)/analytics/page.tsx` and `src/components/analytics/` first to find the exact streak-rendering component before editing)

**Interfaces:**
- Produces: `NumberTicker` — `function NumberTicker({ value }: { value: number }): JSX.Element`, renders the target integer immediately (no async layout-effect animation needed for correctness — Framer Motion's `animate` handles the visual count-up client-side) with the final value always present in the DOM for testability.

- [ ] **Step 1: Write the failing test**

```tsx
// src/components/magicui/number-ticker.test.tsx
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { NumberTicker } from "./number-ticker";

describe("NumberTicker", () => {
  it("renders the target value", () => {
    render(<NumberTicker value={7} />);
    expect(screen.getByText("7")).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/components/magicui/number-ticker.test.tsx`
Expected: FAIL — module not found

- [ ] **Step 3: Implement**

```tsx
// src/components/magicui/number-ticker.tsx
"use client";

import { motion, useMotionValue, useSpring, useTransform } from "framer-motion";
import { useEffect, useRef } from "react";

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
```

Note: the initial server-rendered/test-rendered text content is `{value}` (the target number itself, satisfying the test above and avoiding a "0 then animates up" flash on slow hydration); the `useEffect`-driven spring only re-writes `textContent` client-side once mounted, purely as a visual enhancement.

Then find the streak stat tile (read `src/app/(dashboard)/analytics/page.tsx` to locate exactly where the streak number is rendered — likely inside a `StatTile` component in `src/components/analytics/`) and swap the raw `{streak}` number for `<NumberTicker value={streak} />`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/components/magicui/number-ticker.test.tsx`
Expected: PASS

- [ ] **Step 5: Run the existing analytics tests to confirm no regression**

Run: `npx vitest run src/components/analytics`
Expected: all pre-existing analytics component tests still pass.

- [ ] **Step 6: Run the full suite and build**

Run: `npm test && npm run build`
Expected: all tests pass, build succeeds.

- [ ] **Step 7: Commit**

```bash
git add src/components/magicui/number-ticker.tsx src/components/magicui/number-ticker.test.tsx src/components/analytics
git commit -m "feat: animate the analytics streak counter with NumberTicker"
```

---

### Task 11: SEO metadata and social preview

**Files:**
- Modify: `src/app/layout.tsx`
- Create: `public/og-image.png` (AI-generated — see step 1)

**Interfaces:** None (metadata-only change).

- [ ] **Step 1: Source the OG image**

No existing brand asset was available (`public/` only has Next.js starter SVGs), so a real one was generated via the Higgsfield MCP (`nano_banana_pro`, 16:9): a dark-charcoal background with the "Studify" wordmark in the magenta→orange accent gradient and a soft glow behind it — deliberately matching the same accent tokens and mood as the `Spotlight`/`AnimatedGradientText` components built in Tasks 1–2. Download the generated asset and save it as `public/og-image.png`:

```bash
curl -o public/og-image.png "https://d8j0ntlcm91z4.cloudfront.net/user_3GXAusHohjgvI3xLQNDgaHHVZFa/hf_20260716_101423_6fe58189-83ff-49be-b784-9a85b45026fa.png"
```

This is a placeholder-quality first pass (AI-generated, not hand-designed brand art) but is real, on-brand, non-generic imagery — good enough to ship for now and swap later if a designer produces official brand assets.

- [ ] **Step 2: Expand metadata**

```tsx
// src/app/layout.tsx (metadata export — replace the existing minimal metadata object)
export const metadata: Metadata = {
  metadataBase: new URL("https://studify.app"),
  title: {
    default: "Studify — Your AI-powered study companion",
    template: "%s · Studify",
  },
  description:
    "Studify turns your own notes into grounded AI chat, summaries, and quizzes — study smarter, not harder.",
  openGraph: {
    title: "Studify — Your AI-powered study companion",
    description:
      "Studify turns your own notes into grounded AI chat, summaries, and quizzes — study smarter, not harder.",
    url: "https://studify.app",
    siteName: "Studify",
    images: ["/og-image.png"],
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "Studify — Your AI-powered study companion",
    description:
      "Studify turns your own notes into grounded AI chat, summaries, and quizzes — study smarter, not harder.",
    images: ["/og-image.png"],
  },
};
```

Replace `https://studify.app` with the project's actual production domain if it differs — check `vercel.json`/Vercel project settings or ask before assuming.

- [ ] **Step 3: Run the full suite and build**

Run: `npm test && npm run build`
Expected: all tests pass, build succeeds (metadata changes don't affect test suite but must not break the build).

- [ ] **Step 4: Commit**

```bash
git add src/app/layout.tsx public/og-image.png
git commit -m "feat: add SEO/OG metadata and social preview image"
```

---

### Task 12: 3D hero scene deep-dive — glass jellyfish, orbiting card carousel, bloom, perf fix

> This task documents everything actually built through hands-on iteration with the user *after* Task 7 shipped, replacing the Task 4 code samples as the accurate description of `src/components/marketing/scroll-hero-scene.tsx`. It was built interactively (screenshot → fix → screenshot → fix), not test-first, which is why the steps below read as "what changed and why" rather than red/green TDD steps — same precedent as `RotatingBlob`'s `useFrame` itself, which has never had a dedicated behavioral test (no jsdom WebGL context). **Status: implemented in the working tree, not yet committed** — see Step 9.

**Files:**
- Modify: `src/components/marketing/scroll-hero-scene.tsx` (all changes below)

**Interfaces:**
- Consumes: `BorderBeam` (`@/components/magicui/border-beam`, pre-existing), `FEATURES` (`@/components/marketing/feature-grid`, pre-existing).
- Produces: no new exports beyond what Task 4/5 already had (`scrollProgressToRotation`, `scrollProgressToBurstScale`, `scrollProgressToRecedeScale`, `resolveAccentColors`) — this task only changes internal implementation and JSX, not the file's public surface. **Task 13 depends on the exact current shape of this file** (see its Interfaces section) — read this task fully before starting Task 13.

- [x] **Step 1: Turn the sphere into a jellyfish with orbiting feature cards**

The plain distorted sphere from Task 4/5 became a squashed-dome "bell" with trailing tentacle cylinders (`RotatingBlob`), and the four `FEATURES` (previously a static grid in `marketing-page.tsx`) now render as `FeatureOrbitCard3D` — real 3D objects via drei's `<Html transform>` that orbit the jellyfish, driven by `scrollYProgress` windows (`FeatureOrbitCards` assigns each card a slice of scroll range via `FEATURE_SECTION_START`). This pulled `FeatureGrid` down to being a pure scroll-space spacer (`<div style={{ height: ... }} />`) — the cards themselves no longer live in `marketing-page.tsx`'s DOM flow.

- [x] **Step 2: Orbit math evolved from a single mirrored loop to a 4-card elliptical carousel**

Iterated through several shapes (full loop → satellite-ring pass → directed arc) before landing on the current design: `ORBIT_RADIUS_X = 6.5` / `ORBIT_RADIUS_Z = 1.8` (elliptical — wide left/right swing, shallow front/back so cards never clip the camera or the jellyfish's bell), all 4 `FeatureOrbitCard3D` instances share one scroll window and are spaced via `phaseOffset={index * (Math.PI / 2)}` (exactly 90° apart, so as one swings to the back the next is already coming in from the right — see `FeatureOrbitCards`). `orbitProgress()` reshapes linear scroll into eased motion that also decelerates to a near-standstill at the front-facing midpoint (`READING_PAUSE_STRENGTH`), giving a "reading pause." Each card's `rotation.y` blends from a bounded side-tilt (`MAX_TILT_RADIANS = 0.6`) down to perfectly flat as it nears the front (`frontCloseness = Math.max(0, Math.cos(angle))`).

- [x] **Step 3: Card styling — shadcn/Tailwind glassmorphism + Magic UI BorderBeam, with the 4x scale-down trick for crisp text**

The card's inner `<div>` uses `bg-black/80` (a solid, not `backdrop-blur`, since CSS `backdrop-filter` was breaking the WebGL depth buffer and clipping a chunk out of the jellyfish mesh — a real bug hit and fixed during this work), `overflow-hidden rounded-[3rem]`, `antialiased transform-gpu`, and mounts `<BorderBeam />` (from `src/components/magicui/border-beam.tsx`, pre-existing) inside a `relative` parent so the beam traces the rounded corners. Text was blurry because `Html transform` renders the DOM at literal CSS pixel density regardless of 3D `scale` — fixed via the standard drei "scale-down" trick: every CSS dimension (`w-320`, `p-28`, `text-7xl`, `text-[56px]`, etc.) is exactly 4x what it would otherwise be, while `<Html scale={0.1}>` is exactly 1/4 of what it'd otherwise be, netting the same on-screen size at 4x the effective pixel density. `occlude` is intentionally **omitted** (not `"blending"`) — that occlusion mode's depth-buffer read was the root cause of the black-void clipping bug above.

- [x] **Step 4: Jellyfish material — MeshTransmissionMaterial + Float + a breathing pulse**

The bell's material changed from `MeshDistortMaterial` to drei's `MeshTransmissionMaterial` (`transmission={1}`, `thickness={0.4}`, `roughness={0.25}`, `ior={1.2}`, `chromaticAberration`/`distortion` for a refractive gel look, `color`/`attenuationColor` driven by the existing theme-aware accent hex pair, `emissive`/`emissiveIntensity` for a soft inner glow). The whole `RotatingBlob` group is wrapped in drei's `<Float speed={1.2} rotationIntensity={0.15} floatIntensity={0.6}>` for an independent gentle bob/rotate, and a `Math.sin(elapsedTime * BREATH_SPEED) * BREATH_AMPLITUDE` term is multiplied into the existing scroll-driven burst/recede scale so it reads as physically breathing.

- [x] **Step 5: Bioluminescent bloom**

Installed `@react-three/postprocessing` (user confirmed the install explicitly, per this project's now-standing rule — see the `feedback_prefer-ecosystem` memory — to ask before adding a new dependency rather than assuming). Added `<EffectComposer><Bloom intensity={0.6} luminanceThreshold={0.25} luminanceSmoothing={0.3} mipmapBlur /></EffectComposer>` as a sibling of the `<Suspense>` block inside `<Canvas>`, tuned via `luminanceThreshold` so only the jellyfish's own emissive glow blooms rather than washing out the whole scene.

- [x] **Step 6: Performance fix — pointer moved from `useState` to a ref**

`ScrollHeroScene`'s cursor-tracking `pointer` was `useState`, updated on every raw `pointermove` event — re-rendering the entire `<Canvas>` React tree dozens of times a second, which was the actual (not hypothetical) source of a reported stutter/low-frame-rate bug. Changed to `const pointer = useRef({ x: 0, y: 0 })`, mutated directly in the `onPointerMove` handler and read directly inside `RotatingBlob`'s `useFrame` via `pointer.current` — bypasses React's render cycle for this value entirely. `RotatingBlob`'s prop type is now `RefObject<{ x: number; y: number }>` instead of a plain object.

- [x] **Step 7: Hoisted per-frame constants**

`MAX_TILT_RADIANS` and the card fade-in/out fraction (now `CARD_FADE_EDGE`) were literals re-declared inside `useFrame` every frame; both are now module-level `const`s alongside the other orbit constants (`ORBIT_RADIUS_X`, `ORBIT_RADIUS_Z`, etc.) at the top of the file.

- [ ] **Step 8: Verify before committing**

Run: `npx tsc --noEmit -p .` and `npx vitest run`
Expected: no new errors/failures (this task changed no test files — `scroll-hero-scene.test.tsx`'s existing pure-function tests for `scrollProgressToRotation`/`scrollProgressToBurstScale`/`scrollProgressToRecedeScale`/`resolveAccentColors` should still pass unmodified, since none of those functions' signatures changed).

- [ ] **Step 9: Commit**

The working tree currently has these changes unstaged. Commit them as their own checkpoint before starting Task 13, so Task 13's diff is easy to review in isolation:

```bash
git add src/components/marketing/scroll-hero-scene.tsx
git commit -m "$(cat <<'EOF'
feat: upgrade hero jellyfish to glass material with bloom, fix orbit-card render bugs and pointer-state perf issue

EOF
)"
```

---

### Task 13: Cursor-reactive jellyfish swarm (replaces the robot mascot)

**Goal:** Remove the robot mascot (Task 7) and replace the hero's cursor interaction with a dark, ambient swarm of ~150 tiny glass jellyfish that drift continuously, get repelled by the cursor, and only light up near a cursor-bound point light.

**Architecture:** A new `JellyfishSwarm` component (`src/components/marketing/jellyfish-swarm.tsx`) renders one `InstancedMesh` inside `ScrollHeroScene`'s existing `<Canvas>` (the one described in Task 12). Each frame, `useFrame` projects the R3F-tracked pointer (`state.pointer`) onto a fixed-depth plane to get one 3D cursor point, then for every instance computes a drift offset (pure function) plus a repulsion displacement (pure function) and writes the result directly into the instance's transform matrix via a single reused `Object3D` — no React state, no per-instance components. A `PointLight` is bound to the same cursor point each frame. The scene's ambient/point lights are dimmed so the swarm is mostly dark except near the cursor light.

**Tech Stack:** React Three Fiber (`useFrame`, `useThree`), three.js (`InstancedMesh`, `Object3D`, `Raycaster`, `Plane`, `Vector3`, `PointLight`), Vitest for pure-function unit tests.

**Task-specific constraints** (in addition to this plan's Global Constraints above):
- Instance count: 150 (`SWARM_COUNT`).
- Rendering approach: one `InstancedMesh` + per-instance `Object3D` matrix mutation in `useFrame`, written via `mesh.setMatrixAt` / `instanceMatrix.needsUpdate = true`. No custom `ShaderMaterial`/GLSL vertex shader.
- Instance material: `MeshPhysicalMaterial` with `transmission`/`roughness`/`thickness`/low `opacity` (not `MeshTransmissionMaterial`, which is too expensive per-instance at this count).
- Cursor mapping: project the pointer onto a single fixed-depth plane once per frame (not per-instance, not per-depth-layer).
- The main jellyfish (`RotatingBlob`, as described in Task 12) and its existing pointer-tilt behavior are unchanged.
- `JellyfishSwarm` is only reachable via `ScrollHeroScene`'s normal-motion branch; the existing `prefersReducedMotion` early-return to `ReducedMotionFallback` already keeps it out of the reduced-motion path — no extra check needed inside the component itself.
- Pure per-instance math (`computeDrift`, `computeRepulsion`) must be exported and unit-tested; the `useFrame` loop and `InstancedMesh` JSX wiring are not unit-tested, matching how `RotatingBlob`'s `useFrame` isn't tested today.

#### Task 13.1: Remove the robot mascot

**Files:**
- Delete: `src/components/marketing/robot-mascot.tsx`
- Delete: `src/components/marketing/robot-mascot.test.tsx`
- Modify: `src/components/marketing/marketing-page.tsx`

**Interfaces:**
- Consumes: nothing from other tasks.
- Produces: nothing later tasks depend on (this is a pure removal).

- [ ] **Step 1: Remove the import and usage from `marketing-page.tsx`**

Current content of `src/components/marketing/marketing-page.tsx`:

```tsx
import { Spotlight } from "@/components/aceternity/spotlight";
import { AnimatedGradientText } from "@/components/magicui/animated-gradient-text";
import { ArchitectureReveal } from "@/components/marketing/architecture-reveal";
import { FeatureGrid } from "@/components/marketing/feature-grid";
import { MarketingNav } from "@/components/marketing/marketing-nav";
import { RobotMascot } from "@/components/marketing/robot-mascot";
import { ScrollHeroScene } from "@/components/marketing/scroll-hero-scene";
import { SignUpButton } from "@/components/marketing/sign-up-button";

export default function MarketingPage() {
  return (
    <div className="relative min-h-screen overflow-hidden">
      <ScrollHeroScene />
      <Spotlight className="left-1/2 top-[-10rem] -translate-x-1/2" />
      <MarketingNav />
      <main className="mx-auto flex min-h-[220vh] max-w-4xl flex-col items-center px-6 pb-32 pt-24 text-center">
        <ArchitectureReveal>
          <h1 className="text-5xl font-bold tracking-tight sm:text-6xl">
            Study smarter with{" "}
            <AnimatedGradientText>your own notes, powered by AI</AnimatedGradientText>
          </h1>
        </ArchitectureReveal>
        <ArchitectureReveal className="mt-6">
          <p className="max-w-2xl text-lg text-muted-foreground">
            Studify turns the notes you already have into grounded answers, summaries, and quizzes —
            so you spend your time studying, not organizing.
          </p>
        </ArchitectureReveal>
        <div className="mt-10">
          <SignUpButton />
        </div>
        <FeatureGrid />
      </main>
      <RobotMascot />
    </div>
  );
}
```

Replace it with:

```tsx
import { Spotlight } from "@/components/aceternity/spotlight";
import { AnimatedGradientText } from "@/components/magicui/animated-gradient-text";
import { ArchitectureReveal } from "@/components/marketing/architecture-reveal";
import { FeatureGrid } from "@/components/marketing/feature-grid";
import { MarketingNav } from "@/components/marketing/marketing-nav";
import { ScrollHeroScene } from "@/components/marketing/scroll-hero-scene";
import { SignUpButton } from "@/components/marketing/sign-up-button";

export default function MarketingPage() {
  return (
    <div className="relative min-h-screen overflow-hidden">
      <ScrollHeroScene />
      <Spotlight className="left-1/2 top-[-10rem] -translate-x-1/2" />
      <MarketingNav />
      <main className="mx-auto flex min-h-[220vh] max-w-4xl flex-col items-center px-6 pb-32 pt-24 text-center">
        <ArchitectureReveal>
          <h1 className="text-5xl font-bold tracking-tight sm:text-6xl">
            Study smarter with{" "}
            <AnimatedGradientText>your own notes, powered by AI</AnimatedGradientText>
          </h1>
        </ArchitectureReveal>
        <ArchitectureReveal className="mt-6">
          <p className="max-w-2xl text-lg text-muted-foreground">
            Studify turns the notes you already have into grounded answers, summaries, and quizzes —
            so you spend your time studying, not organizing.
          </p>
        </ArchitectureReveal>
        <div className="mt-10">
          <SignUpButton />
        </div>
        <FeatureGrid />
      </main>
    </div>
  );
}
```

- [ ] **Step 2: Delete the robot mascot files**

```bash
rm src/components/marketing/robot-mascot.tsx src/components/marketing/robot-mascot.test.tsx
```

- [ ] **Step 3: Confirm no other references remain**

Run: `grep -rn "RobotMascot\|robot-mascot" src`
Expected: no output (no matches).

- [ ] **Step 4: Run the test suite and typecheck**

Run: `npx vitest run` and `npx tsc --noEmit -p .`
Expected: both pass with no failures/errors related to the marketing page or robot mascot.

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "$(cat <<'EOF'
feat: remove robot mascot ahead of jellyfish swarm

EOF
)"
```

#### Task 13.2: Pure drift and repulsion math, with tests

**Files:**
- Create: `src/components/marketing/jellyfish-swarm.tsx`
- Create: `src/components/marketing/jellyfish-swarm.test.tsx`

**Interfaces:**
- Consumes: nothing from other tasks.
- Produces:
  - `type Vector3Like = { x: number; y: number; z: number }` — exported from `jellyfish-swarm.tsx`.
  - `export function computeDrift(home: Vector3Like, t: number, phase: number, speed: number, driftRadius: number): Vector3Like`
  - `export function computeRepulsion(position: Vector3Like, cursor: Vector3Like, radius: number, strength: number): Vector3Like` — returns a **displacement to add** to `position` (zero vector when `position` is at or beyond `radius` from `cursor`, or exactly at `cursor`).
  - Task 13.3 imports both of these plus `Vector3Like` from this file.

- [ ] **Step 1: Write the failing tests**

Create `src/components/marketing/jellyfish-swarm.test.tsx`:

```tsx
import { describe, expect, it } from "vitest";
import { computeDrift, computeRepulsion } from "./jellyfish-swarm";

describe("computeDrift", () => {
  const home = { x: 2, y: -1, z: 0.5 };

  it("returns the home position unchanged when driftRadius is 0", () => {
    expect(computeDrift(home, 5, 1.2, 0.3, 0)).toEqual(home);
  });

  it("offsets away from home when driftRadius is nonzero", () => {
    const result = computeDrift(home, 5, 1.2, 0.3, 0.8);
    expect(result).not.toEqual(home);
  });

  it("keeps the x offset within driftRadius for any t", () => {
    const driftRadius = 0.8;
    for (let t = 0; t < 20; t += 0.37) {
      const result = computeDrift(home, t, 1.2, 0.3, driftRadius);
      expect(Math.abs(result.x - home.x)).toBeLessThanOrEqual(driftRadius + 1e-9);
    }
  });

  it("is periodic in t with period 2*PI/speed on the x axis", () => {
    const speed = 0.3;
    const period = (2 * Math.PI) / speed;
    const a = computeDrift(home, 4, 1.2, speed, 0.8);
    const b = computeDrift(home, 4 + period, 1.2, speed, 0.8);
    expect(b.x).toBeCloseTo(a.x, 5);
  });
});

describe("computeRepulsion", () => {
  it("returns zero displacement when the position is exactly at the radius boundary", () => {
    const position = { x: 2, y: 0, z: 0 };
    const cursor = { x: 0, y: 0, z: 0 };
    expect(computeRepulsion(position, cursor, 2, 3)).toEqual({ x: 0, y: 0, z: 0 });
  });

  it("returns zero displacement when the position is beyond the radius", () => {
    const position = { x: 5, y: 0, z: 0 };
    const cursor = { x: 0, y: 0, z: 0 };
    expect(computeRepulsion(position, cursor, 2, 3)).toEqual({ x: 0, y: 0, z: 0 });
  });

  it("returns zero displacement when the position exactly matches the cursor", () => {
    const point = { x: 1, y: 1, z: 1 };
    expect(computeRepulsion(point, point, 2, 3)).toEqual({ x: 0, y: 0, z: 0 });
  });

  it("pushes the position directly away from the cursor when within radius", () => {
    const position = { x: 1, y: 0, z: 0 };
    const cursor = { x: 0, y: 0, z: 0 };
    // distance = 1, radius = 2, strength = 3 -> falloff = 1 - 1/2 = 0.5 -> push = 1.5
    const result = computeRepulsion(position, cursor, 2, 3);
    expect(result.x).toBeCloseTo(1.5);
    expect(result.y).toBeCloseTo(0);
    expect(result.z).toBeCloseTo(0);
  });

  it("pushes harder the closer the position is to the cursor", () => {
    const cursor = { x: 0, y: 0, z: 0 };
    const near = computeRepulsion({ x: 0.5, y: 0, z: 0 }, cursor, 2, 3);
    const far = computeRepulsion({ x: 1.5, y: 0, z: 0 }, cursor, 2, 3);
    expect(near.x).toBeGreaterThan(far.x);
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run src/components/marketing/jellyfish-swarm.test.tsx`
Expected: FAIL — `jellyfish-swarm.tsx` doesn't exist yet (module not found).

- [ ] **Step 3: Implement the pure math functions**

Create `src/components/marketing/jellyfish-swarm.tsx`:

```tsx
export type Vector3Like = { x: number; y: number; z: number };

/**
 * A gentle, bounded, periodic wander around `home`, desynced across
 * instances via `phase`. Each axis uses a different frequency multiplier so
 * the path isn't a flat circle/line — it reads as an organic drift.
 */
export function computeDrift(
  home: Vector3Like,
  t: number,
  phase: number,
  speed: number,
  driftRadius: number,
): Vector3Like {
  const angle = t * speed + phase;
  return {
    x: home.x + Math.sin(angle) * driftRadius,
    y: home.y + Math.cos(angle * 0.7) * driftRadius * 0.5,
    z: home.z + Math.sin(angle * 0.5) * driftRadius * 0.5,
  };
}

/**
 * Displacement to add to `position` so it's pushed directly away from
 * `cursor`, strongest at zero distance and fading linearly to zero at
 * `radius`. Returns a zero vector outside the radius (or exactly at the
 * cursor, to avoid a divide-by-zero direction).
 */
export function computeRepulsion(
  position: Vector3Like,
  cursor: Vector3Like,
  radius: number,
  strength: number,
): Vector3Like {
  const dx = position.x - cursor.x;
  const dy = position.y - cursor.y;
  const dz = position.z - cursor.z;
  const distance = Math.hypot(dx, dy, dz);
  if (distance === 0 || distance >= radius) {
    return { x: 0, y: 0, z: 0 };
  }
  const falloff = 1 - distance / radius;
  const push = falloff * strength;
  return {
    x: (dx / distance) * push,
    y: (dy / distance) * push,
    z: (dz / distance) * push,
  };
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run src/components/marketing/jellyfish-swarm.test.tsx`
Expected: PASS, all 10 tests green.

- [ ] **Step 5: Commit**

```bash
git add src/components/marketing/jellyfish-swarm.tsx src/components/marketing/jellyfish-swarm.test.tsx
git commit -m "$(cat <<'EOF'
feat: add pure drift/repulsion math for jellyfish swarm

EOF
)"
```

#### Task 13.3: `JellyfishSwarm` R3F component

**Files:**
- Modify: `src/components/marketing/jellyfish-swarm.tsx` (append the component below the Task 13.2 functions)

**Interfaces:**
- Consumes: `Vector3Like`, `computeDrift`, `computeRepulsion` from Task 13.2 (same file).
- Produces: `export function JellyfishSwarm({ accentFrom, accentTo }: { accentFrom: string; accentTo: string }): JSX.Element` — Task 13.4 imports this and renders `<JellyfishSwarm accentFrom={from} accentTo={to} />` inside `ScrollHeroScene`'s `<Canvas>`, reusing the `from`/`to` accent strings `ScrollHeroScene` already computes via `resolveAccentColors`.

**Design notes for the implementer:**
- The cursor's screen position is read from React Three Fiber's own per-frame `state.pointer` (normalized device coordinates, -1..1, automatically tracked by the `Canvas` from real pointer/touch events) — do **not** add a second manual pointer listener; R3F already provides this for free to any component under the `Canvas`. (This is a different pointer source than the manual `pointer` ref `ScrollHeroScene` maintains for `RotatingBlob`'s tilt — see Task 12 Step 6 — the two are independent and both are fine to keep.)
- Project that pointer onto a fixed-depth plane (`z = CURSOR_PLANE_Z`) once per frame using a reused `THREE.Raycaster` and `THREE.Plane`, to get one `THREE.Vector3` cursor point shared by every instance and the light.
- Generate the 150 instances' home positions/phases/speeds/scales once via `useMemo` (empty deps) — never regenerate per frame.
- Mutate a single reused `THREE.Object3D` ("dummy") per instance per frame, writing its computed matrix into the `InstancedMesh` via `setMatrixAt`, then flip `instanceMatrix.needsUpdate = true` once after the loop.

- [ ] **Step 1: Append the component to `jellyfish-swarm.tsx`**

Add these imports to the top of `src/components/marketing/jellyfish-swarm.tsx` (above the `Vector3Like` type from Task 13.2):

```tsx
"use client";

import { useFrame } from "@react-three/fiber";
import { useMemo, useRef } from "react";
import type { InstancedMesh, PointLight } from "three";
import { Object3D, Plane, Raycaster, Vector3 } from "three";
```

Then append this below `computeRepulsion`:

```tsx
const SWARM_COUNT = 150;
// Home positions are scattered across this box (world units), mostly behind
// and around the main jellyfish (which sits near the origin; the camera
// rests at roughly z=5.5 after IntroCameraDescent).
const SWARM_HOME_RANGE_X = 9;
const SWARM_HOME_RANGE_Y = 5;
const SWARM_HOME_Z_MIN = -6;
const SWARM_HOME_Z_MAX = 2;
const DRIFT_RADIUS_MIN = 0.3;
const DRIFT_RADIUS_MAX = 0.9;
const DRIFT_SPEED_MIN = 0.15;
const DRIFT_SPEED_MAX = 0.4;
const SWARM_SCALE_MIN = 0.05;
const SWARM_SCALE_MAX = 0.16;
// How far (world units) a cursor push reaches, and how strong it is at zero
// distance -- see computeRepulsion above.
const REPULSION_RADIUS = 2.2;
const REPULSION_STRENGTH = 2.5;
// The depth (world Z) the cursor is projected onto each frame.
const CURSOR_PLANE_Z = 0.5;
const CURSOR_LIGHT_INTENSITY = 8;
const CURSOR_LIGHT_DISTANCE = 4;
const CURSOR_LIGHT_DECAY = 2;
// Matches the main jellyfish's bell squash ratio (see RotatingBlob in
// scroll-hero-scene.tsx) so the tiny swarm reads as the same species.
const BELL_SQUASH_Y = 0.62;

type SwarmInstance = {
  home: Vector3Like;
  phase: number;
  speed: number;
  driftRadius: number;
  scale: number;
};

function randomInRange(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

function createSwarmInstances(): SwarmInstance[] {
  return Array.from({ length: SWARM_COUNT }, () => ({
    home: {
      x: randomInRange(-SWARM_HOME_RANGE_X, SWARM_HOME_RANGE_X),
      y: randomInRange(-SWARM_HOME_RANGE_Y, SWARM_HOME_RANGE_Y),
      z: randomInRange(SWARM_HOME_Z_MIN, SWARM_HOME_Z_MAX),
    },
    phase: randomInRange(0, Math.PI * 2),
    speed: randomInRange(DRIFT_SPEED_MIN, DRIFT_SPEED_MAX),
    driftRadius: randomInRange(DRIFT_RADIUS_MIN, DRIFT_RADIUS_MAX),
    scale: randomInRange(SWARM_SCALE_MIN, SWARM_SCALE_MAX),
  }));
}

/**
 * A dark, ambient swarm of tiny glass jellyfish behind the hero's main
 * jellyfish. Each instance drifts continuously and is pushed away from the
 * cursor's projected position; a point light bound to the same cursor
 * position is the only thing that makes nearby instances visible, since the
 * surrounding scene lighting is intentionally very dim (see
 * ScrollHeroScene's ambientLight/pointLight intensities).
 */
export function JellyfishSwarm({ accentFrom, accentTo }: { accentFrom: string; accentTo: string }) {
  const meshRef = useRef<InstancedMesh>(null);
  const lightRef = useRef<PointLight>(null);
  const instances = useMemo(createSwarmInstances, []);
  const dummy = useMemo(() => new Object3D(), []);
  const raycaster = useMemo(() => new Raycaster(), []);
  const cursorPlane = useMemo(() => new Plane(new Vector3(0, 0, 1), -CURSOR_PLANE_Z), []);
  const cursorPoint = useMemo(() => new Vector3(0, 0, CURSOR_PLANE_Z), []);

  useFrame((state) => {
    if (!meshRef.current) return;

    // One projection per frame (not per-instance): if the ray is parallel to
    // the plane (no intersection), intersectPlane leaves cursorPoint
    // untouched, so it just holds its last valid position for that frame.
    raycaster.setFromCamera(state.pointer, state.camera);
    raycaster.ray.intersectPlane(cursorPlane, cursorPoint);

    const t = state.clock.elapsedTime;
    for (let i = 0; i < instances.length; i++) {
      const instance = instances[i];
      const drifted = computeDrift(instance.home, t, instance.phase, instance.speed, instance.driftRadius);
      const repulsion = computeRepulsion(drifted, cursorPoint, REPULSION_RADIUS, REPULSION_STRENGTH);
      dummy.position.set(drifted.x + repulsion.x, drifted.y + repulsion.y, drifted.z + repulsion.z);
      dummy.scale.set(instance.scale, instance.scale * BELL_SQUASH_Y, instance.scale);
      dummy.updateMatrix();
      meshRef.current.setMatrixAt(i, dummy.matrix);
    }
    meshRef.current.instanceMatrix.needsUpdate = true;

    if (lightRef.current) {
      lightRef.current.position.copy(cursorPoint);
    }
  });

  return (
    <>
      <instancedMesh ref={meshRef} args={[undefined, undefined, SWARM_COUNT]}>
        <sphereGeometry args={[1, 12, 12]} />
        <meshPhysicalMaterial
          color={accentTo}
          transmission={0.9}
          roughness={0.3}
          thickness={0.3}
          transparent
          opacity={0.5}
          emissive={accentFrom}
          emissiveIntensity={0.3}
        />
      </instancedMesh>
      <pointLight
        ref={lightRef}
        color={accentTo}
        intensity={CURSOR_LIGHT_INTENSITY}
        distance={CURSOR_LIGHT_DISTANCE}
        decay={CURSOR_LIGHT_DECAY}
      />
    </>
  );
}
```

- [ ] **Step 2: Typecheck**

Run: `npx tsc --noEmit -p .`
Expected: no errors in `jellyfish-swarm.tsx`.

- [ ] **Step 3: Run the full test suite**

Run: `npx vitest run`
Expected: all tests still pass (this step adds no new tests — the component itself isn't unit-tested per this task's constraints — but must not break existing ones).

- [ ] **Step 4: Commit**

```bash
git add src/components/marketing/jellyfish-swarm.tsx
git commit -m "$(cat <<'EOF'
feat: add JellyfishSwarm instanced-mesh component

EOF
)"
```

#### Task 13.4: Wire the swarm into the scene and dim ambient lighting

**Files:**
- Modify: `src/components/marketing/scroll-hero-scene.tsx` (imports, and the `<Canvas>` body's lights + child list)

**Interfaces:**
- Consumes: `JellyfishSwarm` from Task 13.3 (`@/components/marketing/jellyfish-swarm`).
- Produces: nothing further (this is the final integration task for the whole plan).

- [ ] **Step 1: Add the import**

In `src/components/marketing/scroll-hero-scene.tsx`, add this line to the import block (alongside the existing `@/components/...` imports):

```tsx
import { JellyfishSwarm } from "@/components/marketing/jellyfish-swarm";
```

- [ ] **Step 2: Dim the scene's ambient/point lights and mount the swarm**

Read the current `<Canvas>` block first (it now matches Task 12's description, not Task 4's original code sample) and locate the `ambientLight`/`pointLight`/`Suspense` lines. Lower the three light intensities substantially and add `<JellyfishSwarm accentFrom={from} accentTo={to} />` as a sibling of `RotatingBlob` inside the `<Suspense>` block:

```tsx
{/* Kept dim on purpose: the jellyfish swarm below should mostly read
    as dark silhouettes, lighting up only near the cursor's point
    light (see JellyfishSwarm). The main jellyfish stays visible via
    its own MeshTransmissionMaterial emissive glow. */}
<ambientLight intensity={0.15} />
<pointLight position={[5, 5, 5]} intensity={0.35} color={to} />
<pointLight position={[-5, -3, 2]} intensity={0.25} color={from} />
<Suspense fallback={<LoadingPlaceholder />}>
  <RotatingBlob scrollYProgress={scrollYProgress} pointer={pointer} />
  <JellyfishSwarm accentFrom={from} accentTo={to} />
  <FeatureOrbitCards scrollYProgress={scrollYProgress} />
  <Environment preset="city" />
</Suspense>
```

- [ ] **Step 3: Typecheck and run the full test suite**

Run: `npx tsc --noEmit -p .` then `npx vitest run`
Expected: both pass with no errors/failures.

- [ ] **Step 4: Manual visual check**

Run: `npm run dev`, open the marketing page in a browser, and confirm:
- The hero background is noticeably darker/dimmer than before.
- Moving the cursor over the hero reveals small glassy shapes near the pointer that fade back into darkness as the cursor moves away.
- Instances near the cursor visibly spread away from it, then drift back once the cursor moves off.
- The main jellyfish and feature-card carousel still look and behave as before (still tilts toward the cursor, cards still orbit).

This step has no automated pass/fail — note any tuning needed (e.g. `REPULSION_STRENGTH`, `CURSOR_LIGHT_INTENSITY`, light dimming amounts) as follow-up adjustments to the constants at the top of `jellyfish-swarm.tsx` / the light intensities in `scroll-hero-scene.tsx`.

- [ ] **Step 5: Commit**

```bash
git add src/components/marketing/scroll-hero-scene.tsx
git commit -m "$(cat <<'EOF'
feat: mount jellyfish swarm in hero scene, dim ambient lighting

EOF
)"
```

---

## Status (2026-07-16)

**Done and committed** (Tasks 1–7): `/` renders the Bold & Premium marketing landing page (spotlight glow, animated gradient headline, shimmer CTA) for unauthenticated visitors and redirects signed-in users to `/dashboard`; the hero is a scroll-driven, cursor-reactive WebGL scene with a wireframe loading placeholder and reduced-motion video fallback; staggered spring feature-card reveals, scroll-triggered blob/jellyfish burst, and mount-intro camera descent; the wave-style animated theme transition with toggle lock; the cursor-tracking robot mascot and translucent light-mode dashboard background.

**Done, not yet committed** (Task 12): the hero scene's sphere became a jellyfish with an orbiting 4-card carousel (`FeatureOrbitCard3D`/`FeatureOrbitCards`), `MeshTransmissionMaterial` + `Float` + a breathing pulse, `Bloom` postprocessing, shadcn/Tailwind + Magic UI `BorderBeam` card styling with the 4x scale-down text-crispness trick, and a real performance fix (pointer moved from `useState` to a ref). Commit this via Task 12 Step 9 before starting Task 13.

**Not started** (Task 13): removing the robot mascot in favor of a cursor-reactive jellyfish swarm (`JellyfishSwarm`, `InstancedMesh`, drift + repulsion math, cursor-bound point light, dimmed ambient scene lighting).

**Never implemented, still pending, not dropped** (Tasks 8–11): auth screen spotlight treatment (`/sign-in`, `/sign-up`), dashboard sidebar active-route highlighting + gradient wordmark, animated `NumberTicker` analytics streak counter, SEO/OG metadata and social preview image. These were written into the original plan but no corresponding code or commits exist yet — pick them up whenever landing/marketing work resumes after Task 13.

## Definition of done for this phase

- `/` renders the Bold & Premium marketing landing page (spotlight glow, animated gradient headline, feature grid, shimmer CTA) for unauthenticated visitors, and redirects straight to `/dashboard` for signed-in users. ✅
- The landing page hero has a scroll-driven, cursor-reactive WebGL 3D scene (jellyfish + orbiting feature cards, rotation/tilt bound to scroll and pointer) with a wireframe loading placeholder and an AI-generated (Higgsfield) looping video fallback for `prefers-reduced-motion` visitors. ✅
- The hero's cursor interaction is a dark, ambient jellyfish swarm with cursor repulsion and a cursor-bound point light (Task 13), not the robot mascot. ⏳ pending
- `/sign-in` and `/sign-up` render Clerk's widgets inside a shared spotlight-treated auth layout with a wordmark linking home. ⏳ pending (Task 8, never started)
- The dashboard sidebar highlights the active route and carries the gradient wordmark, with no other visual changes to the calmer in-app pages (notes, chat, summaries, quizzes) per the restraint rule. ⏳ pending (Task 9, never started)
- The analytics streak stat animates via `NumberTicker` on mount. ⏳ pending (Task 10, never started)
- Root layout metadata includes OpenGraph/Twitter card data and a Higgsfield-generated social preview image on-brand with the accent gradient. ⏳ pending (Task 11, never started)
- Both dark and light mode were manually checked on the landing page and auth screens (spotlight/gradient opacity looks correct, not just inverted). ✅ for landing (per Task 5/7 manual checks); auth screens pending Task 8.
- `npm test` and `npm run build` both pass with zero failures.
- Every task above is committed separately (Task 12 is the one currently-implemented exception — see Status above).
- **Deferred, not blocking:** the OG image and hero-fallback video are AI-generated placeholders (real, on-brand, but not hand-designed) — swap for official brand art if/when a designer produces it; full cross-browser/device manual QA (same accepted limitation as every prior phase — no browser automation available in this environment beyond `npm run build` + manual `npm run dev` spot-checks).

**This is the final phase (7 of 7).** All landing/marketing/3D-hero work for this project lives in this single plan file going forward — do not create a separate plan doc for further iterations on this scene; append a new numbered task here instead, the way Tasks 12–13 were appended for the jellyfish/swarm work. Once Tasks 8–13 are complete, the new Next.js app reaches feature parity with the old MERN app (studify-six.vercel.app) plus the security/correctness fixes and this visual polish, and is ready to replace it in production.
