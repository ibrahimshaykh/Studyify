# Landing & Marketing Polish (Phase 7 of 7) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship the remaining landing/marketing/dashboard polish on top of the Bold & Premium marketing page and 3D hero scene that already exist â€” this doc describes what's actually in the app today, then lists only the work still left to do.

**Architecture:** An unauthenticated `/` renders `MarketingPage` (nav, hero, feature section); signed-in users are redirected to `/dashboard`. The hero is a `ScrollHeroScene` R3F `<Canvas>` â€” a glass jellyfish plus an orbiting carousel of feature cards, scroll- and cursor-reactive. The dashboard shell, auth screens, and analytics page are calmer, restrained surfaces per the constraints below.

**Tech Stack:** Next.js 16 App Router, Tailwind v4 (CSS-first config), shadcn/ui (`components.json`, `base-nova` style), Framer Motion, React Three Fiber + drei + `@react-three/postprocessing`, Vitest + Testing Library.

## Global Constraints

- Dark theme is default (`defaultTheme="dark"`, `enableSystem={false}` in `src/app/layout.tsx:35`) â€” every new component must look correct in dark mode by default and be explicitly re-checked in light mode, not assumed via blind `dark:` inversion.
- ~~Heavy animation/spotlight/glow effects are confined to marketing + auth surfaces; dashboard pages get calmer treatment only.~~ **Superseded by user decision (2026-07-17):** the dashboard should match the landing page's premium, animated feel (see Task 3). The surviving kernel of the old rule: dashboard motion must stay *fast and functional* (sub-half-second entrances, hover micro-interactions, spring nav) â€” no scroll-hijacking, no WebGL, nothing that makes the working app feel slower.
- Reuse the existing accent tokens already defined in `src/app/globals.css` (`--accent-from`, `--accent-to`, `--accent-glow`, and the `@theme inline` computed `--background-image-accent-gradient`) â€” do not invent new color tokens.
- Aceternity UI and Magic UI are copy-in component libraries (not npm packages) â€” components are hand-written into `src/components/aceternity/` and `src/components/magicui/` respectively, styled with Tailwind + Framer Motion, matching the project's existing TypeScript/shadcn conventions.
- Per the project's standing "prefer existing ecosystem" rule: check shadcn/ui, Magic UI, Tailwind, and React Three Fiber/drei before writing custom CSS or components from scratch; ask before adding a new dependency.
- Every new interactive/logic component gets a Vitest + Testing Library test in the same style as `src/components/theme-toggle.test.tsx`. Pure decorative/animation wrappers with no conditional logic do not need a dedicated test.
- `npm test && npm run build` must pass with zero failures before every commit in this plan.

---

## Current state (as of 2026-07-16)

This section describes what's actually in the codebase right now â€” not a history of how it got here. (That history still exists in `git log` if you need it; it's just not repeated here.)

**Marketing landing page** (`src/components/marketing/marketing-page.tsx`, mounted at `/` for signed-out visitors via `src/app/page.tsx`, which redirects signed-in users to `/dashboard`):
- `MarketingNav` (logo, sign-in/sign-up links, theme toggle).
- `Spotlight` (`src/components/aceternity/spotlight.tsx`) â€” decorative radial-gradient glow.
- Hero copy (`h1`/`p`) with `AnimatedGradientText` (`src/components/magicui/`), sitting over a soft radial background scrim, positioned high on the page (`pt-12` on `<main>`, nudged up from `pt-24` per user feedback) while the page-anchored `Spotlight` glow stays where it was. **Deliberately no CTA button in the hero** â€” the "Get started for free" `ShimmerButton` appears only once, in `FinalCta` at the end of the scroll story, per user decision.
- `ArchitectureReveal`-wrapped headline/subhead for scroll-triggered entrance.
- `FeatureGrid` (`src/components/marketing/feature-grid.tsx`) â€” now just a scroll-space spacer `<div>`; the four `FEATURES` it exports (`AI-grounded chat`, `Instant summaries`, `Adaptive quizzes`, `Study analytics`) render as real 3D objects inside the hero scene, not as DOM cards here.
- `FinalCta` (`src/components/marketing/final-cta.tsx`) â€” the closing beat after the last orbiting card: headline ("Ready to study smarter?" with `AnimatedGradientText`), subhead, and the `SignUpButton` rise into view piece by piece (staggered spring lift + blur dissolve via framer-motion `whileInView` variants, playing once) over a soft `Spotlight` halo. Has a static `prefersReducedMotion` branch, and content-presence tests in `final-cta.test.tsx` (framer's `whileInView` needs the `IntersectionObserver` stub added to `vitest.setup.ts`).
- ~~`RobotMascot`~~ â€” removed (Task 1 below, completed): the cursor interaction now lives inside the 3D scene as `JellyfishSwarm` instead of a DOM-corner mascot.

**3D hero scene** (`src/components/marketing/scroll-hero-scene.tsx`, a client component rendered as a fixed full-viewport background layer):
- `Jellyfish` â€” a squashed-dome bell (`Sphere` + `MeshTransmissionMaterial`: `transmission`, `thickness`, `roughness`, `ior`, `chromaticAberration`/`distortion` for a refractive glass look, theme-aware `color`/`attenuationColor`/`emissive`) with trailing tentacle `Cylinder`s, wrapped in drei's `<Float>` for a gentle independent bob/rotate, plus a `Math.sin`-driven breathing pulse layered onto its scroll-driven burst/recede scale, and a **propulsion stroke**: the bell rhythmically alternates wider+flatter / narrower+taller (`BELL_PULSE_*` constants, via a per-frame `bellRef` scale write â€” the JSX `scale` prop is only the first-paint pose) with the tentacles stretching in the same staggered rhythm, so it reads as physically pushing water rather than floating. Tilts toward the cursor via a `pointer` ref (not `useState` â€” a real perf fix, since state there was re-rendering the whole `Canvas` tree on every `pointermove`). Rests at `JELLY_POSITION` (nudged down/right/back so the hero copy keeps clear air), and past 88% of total scroll it **darts up and off screen** with an ease-in cubic (`scrollProgressToExitOffset`, pure + tested) â€” the finale beat that clears the stage for `FinalCta`. (Renamed from `RotatingBlob` â€” the earlier sphere-based version â€” now that it's a jellyfish; there is no `RotatingBlob` left anywhere in the codebase.)
- `FeatureOrbitCards` / `FeatureOrbitCard3D` â€” the four feature cards as a single carousel: elliptical orbit (`ORBIT_RADIUS_X` wide, `ORBIT_RADIUS_Z` shallow, so they clear both the camera and the jellyfish), each spaced exactly 90Â° apart via `phaseOffset`, with scroll progress reshaped (`orbitProgress`) to ease and briefly pause each card at the front-facing "reading" position. Each card's rotation blends from a bounded side-tilt to perfectly flat as it nears the front. Cards are real `<Html transform>` elements, now **theme-aware**: semantic tokens (`bg-card/95`, `border-border`, `text-card-foreground`/`text-muted-foreground`) so they flip with light/dark automatically, plus an accent-gradient bar (`bg-accent-gradient`) and a soft `--color-accent-glow` corner radial inside each card, and Magic UI's `BorderBeam`. The background is a deliberately SOLID tint â€” no `backdrop-blur`, which breaks the WebGL depth buffer inside `Html transform`. They use the drei "4x scale-down" trick (CSS dimensions 4x larger, `Html scale` 4x smaller) for crisp text at this camera distance. No `transition-*` classes anywhere in the file â€” nothing CSS-side fights the `useFrame`-driven transforms.
- `JellyfishSwarm` (`src/components/marketing/jellyfish-swarm.tsx`, Task 1 below, completed; later reworked to the Oryzo-reference "flowing river" look with live flow + end-of-river bursts) â€” 280 tiny jellyfish, each an open hemisphere bell **with a merged ring of 5 thin tapered tentacles** (`createSwarmJellyGeometry` fuses bell + tentacle cylinders into ONE shared `BufferGeometry` via `mergeGeometries`, so the whole swarm is still a single draw call; tentacles can't sway individually under instancing â€” tumble + drift carries the life), double-sided, squashed to bell proportions, as one `InstancedMesh` (per-instance `Object3D` matrix mutation in `useFrame`). Organized as **70 pods of 4** (1 leader + 3 burst shards sharing the fixed instance budget; shards sit at zero scale, invisible and free, outside their burst window). Pods **swim the length of a parametric river** (`waveHomePosition` + `flowParameter`, both pure + tested) sweeping from far top-left (zâ‰ˆâˆ’14) to right-in-front-of-camera (zâ‰ˆ+3) with a sine meander; starting offsets go through a sine-based clumping transform (`clusterParameter`, pure + tested) piling them into 4 dense knots with dark gaps, and pods travel in one of 3 shared-speed "lanes" (`FLOW_LANES`) so the knots stay coherent while flowing instead of smearing out. Triangular-distributed lateral/vertical offsets give the band a dense core and sparse fringe; intrinsic scale grows up to ~3.4Ã— toward the near end on top of perspective; every instance has a random initial pose plus slow per-axis tumble (shards tumble faster). **When a pod reaches the near end of the river it bursts** (`burstState`, pure + tested): the leader rapidly shrinks away while 3 smaller shards pop outward along fixed random directions, keep separating, fade out via scale, and the pod wraps back to the far origin and regroups â€” fully deterministic from the clock, zero allocations per frame. **Cursor hover repulsion works at every depth**: `computeRayRepulsion` (pure + tested) pushes instances away from the cursor's *ray* (point-to-ray distance, effective radius growing with depth to stay roughly constant in screen size) â€” not from a single fixed-depth projected point, which only ever covered one depth slice. The plane-projected cursor point remains only for positioning the cursor's `PointLight` (tight falloff, main light source against the deliberately dim scene). Material is glossy translucent gel â€” `clearcoat: 1`, low roughness, `transparent`/`opacity`, theme-accent color/emissive â€” with intentionally **no `transmission`**: any transmission > 0 on a `MeshPhysicalMaterial` makes three.js render the entire scene an extra time per frame, invisible on shapes this small/dim.
- `IntroCameraDescent` â€” one-shot camera ease-in from an aerial start position on mount.
- `<Bloom>`/`<EffectComposer multisampling={0}>` (`@react-three/postprocessing`) â€” soft glow on the jellyfish's emissive material, tuned via `luminanceThreshold` so it doesn't wash out the rest of the scene; `multisampling={0}` disables the composer's default 8x MSAA offscreen buffers (nearly invisible with a soft-glass hero and mipmap-blurred bloom, far from free).
- **Scroll smoothing:** `useSpring(scrollYProgress, { stiffness: 100, damping: 30, restDelta: 0.0001 })` sits between raw scroll and everything scroll-driven (jellyfish rotation/burst, card revolution). Mouse wheels deliver position in discrete jumps, so raw binding visibly "steps" regardless of frame rate â€” the spring re-times those jumps into a continuous glide. This is the single biggest smoothness lever in the scene.
- **`<Canvas>` performance props:** `dpr={[1, 1.5]}` (caps render resolution below the 3x native ratio of high-DPI screens), `gl={{ antialias: false, powerPreference: "high-performance" }}` (canvas MSAA is wasted under an EffectComposer; request the discrete GPU), and `frameloop` switches to `"never"` both when the tab is hidden (`visibilitychange`) and while the theme-toggle wave view transition runs (custom `studify:theme-wave-start`/`-end` window events dispatched by `ThemeToggle`), so WebGL never competes with the wave animation. The jellyfish bell's `MeshTransmissionMaterial` also runs its private scene-rerender at `resolution={256} samples={4}` instead of the 1024/10 defaults â€” indistinguishable through its own roughness/distortion blur.
- **Load-in choreography:** drei's `<Preload all />` inside the Suspense boundary compiles every shader and uploads every texture during the loading phase â€” the synchronous first-visible-frame compile was a visible "stops then resumes" hitch right after the scene swapped in. The whole canvas wrapper fades in over 1.6s on mount (framer `motion.div`), the wireframe `LoadingPlaceholder` slowly rotates instead of freezing, and the swarm grows in with a staggered per-pod birth ramp (`introScale`, pure + tested) so nothing pops into existence. **The environment map is generated locally** from three accent-colored `Lightformer` panels (`<Environment resolution={256}>` with children) â€” the old `preset="city"` downloaded an HDRI from a CDN at load time, and a slow/cold fetch left the page stuck on the wireframe indefinitely after a refresh. Never reintroduce a preset here.
- **Text readability scrims:** the hero copy block (`marketing-page.tsx`) and `FinalCta` both sit over a soft radial scrim of `--color-background` (via `color-mix`, blurred, no visible box) so text stays legible over whatever the scene puts behind it, in both themes.
- `ReducedMotionFallback` â€” a looping video, shown instead of the canvas when `prefers-reduced-motion` is set. **Known stale asset:** the video file is `public/hero-blob-fallback.mp4`, generated back when the hero was a plain sphere â€” it no longer matches the jellyfish. Not fixed as part of this doc cleanup since it needs a new video generated, not just a rename; worth a follow-up task if reduced-motion visitors matter enough to prioritize it.
- Pure, tested exports: `scrollProgressToRotation`, `scrollProgressToBurstScale`, `scrollProgressToRecedeScale`, `resolveAccentColors`.

**Dark/light theme system:**
- `next-themes`' `ThemeProvider` (`src/components/providers/theme-provider.tsx`) wraps the whole app in `src/app/layout.tsx`, `attribute="class"`, `defaultTheme="dark"`, `enableSystem={false}` â€” the app opens in dark mode by default and never follows the OS setting; light mode is only reached by explicitly toggling.
- `src/app/globals.css` defines the full shadcn token set twice â€” once under `:root` (light) and once under `.dark` â€” covering `background`/`foreground`/`card`/`popover`/`primary`/`secondary`/`muted`/`accent`/`destructive`/`border`/`input`/`ring`/`chart-*`/`sidebar-*`, plus this project's own `--accent-from`/`--accent-to`/`--accent-glow` pair (magentaâ†’orange in light mode, a brighter pinkâ†’orange in dark mode) that `resolveAccentColors()` in `scroll-hero-scene.tsx` reads to keep the jellyfish/cards theme-reactive instead of hardcoded.
- `ThemeToggle` (`src/components/theme-toggle.tsx`) is how the user actually switches: clicking it triggers a circular wave-style `document.startViewTransition` animation radiating from the click point (with a plain instant fallback where the View Transitions API is unavailable), and the button disables itself for the duration of the transition so it can't be re-triggered mid-animation. It also dispatches `studify:theme-wave-start`/`studify:theme-wave-end` window events around the transition â€” `ScrollHeroScene` listens and freezes its WebGL frameloop for the duration, so the wave animates without competing against the 3D scene for GPU/main-thread time.
- `src/app/(dashboard)/layout.tsx` has a light-mode-only translucency treatment: `bg-background/70 backdrop-blur-xl dark:bg-background` â€” a glassy/translucent shell in light mode, a solid background in dark mode (unchanged from before this treatment was added).
- Every marketing/hero component built in this phase (`Spotlight`, `AnimatedGradientText`, `ShimmerButton`, the jellyfish's `MeshTransmissionMaterial` colors, the feature cards) was manually checked in both modes, not just assumed correct via blind `dark:` inversion â€” per the Global Constraints rule above.

**Auth screens** (Task 2 below, completed; later upgraded): `/sign-in` and `/sign-up` render Clerk's widgets inside a shared layout (`src/app/(auth)/layout.tsx`) with the gradient `Studify` wordmark, the tuned `Spotlight`, and â€” the upgrade â€” `AuthBackdrop` (`src/components/auth/auth-backdrop.tsx`): the landing page's jellyfish river reused as a live WebGL background in a minimal standalone canvas (no scroll wiring, no bloom, single instanced draw call; fades in on mount; skipped under `prefers-reduced-motion`, where the Spotlight carries a static glow; NOT `pointer-events-none`, so the swarm's cursor light/repulsion work in the open space around the card while content above receives its own clicks). The auth card is a theme-aware glass panel (`max-w-lg`, `p-10`, `bg-card/60 backdrop-blur-md border-border`, `BorderBeam` ring) with Clerk `appearance.elements` built from semantic shadcn tokens (plus `w-full max-w-none` on `cardBox`/`card` so Clerk's widget stretches to fill the wider card); the primary button carries the exact `ShimmerButton` accent gradient. `resolveAccentColors` now lives in `src/components/marketing/accent-colors.ts` (re-exported from `scroll-hero-scene.tsx` for compatibility) so the auth bundle doesn't import the whole hero scene for two hexes.

**Magic UI `BorderBeam`** (`src/components/magicui/border-beam.tsx`, used by the 3D feature cards and both auth pages): the traveling border glow is a pre-painted conic-gradient square spun with a compositor-only `transform` animation (`border-beam-rotate` in `globals.css`) inside a mask-composite ring. It was previously implemented by animating a registered `@property` inside the gradient itself, which repainted every host element on every animation frame and was a primary source of scroll jank on the marketing page â€” don't reintroduce that pattern.

**Dashboard experience** (Tasks 3â€“4 below, completed at upgraded scope): ambient corner `Spotlight` aurora + sticky glass header in the shell; a client `Sidebar` with gradient wordmark, `aria-current` active states, and a spring-loaded framer-motion `layoutId` pill that slides between nav items; `PageEnter` giving every page a fast fade/lift/blur entrance per navigation; a dashboard home of quick-access section cards with hover lift + accent hairline + glow; and `NumberTicker`-animated stats on Analytics via the upgraded `StatTile`. The home cards and stat tiles also carry `BorderBeam` (its colors are the `--color-accent-from`/`-to` theme tokens â€” never hardcoded RGB). Full detail in the Task 3/4 sections below.

**Dashboard "living deep-sea" pass (2026-07-17, per user spec â€” no new dependencies, framer-motion + Canvas 2D only, no WebGL on the dashboard per the surviving fast-and-functional kernel):**
- `AbyssBackdrop` (`src/components/layout/abyss-backdrop.tsx`, mounted in the dashboard shell above the aurora, behind content): a massive blurred (blur-3xl) jellyfish SVG silhouette at 5â€“7% opacity drifting across the viewport over ~2 minutes with a 7s bell-contraction pulse (scaleX/scaleY counter-keyframes), plus a Canvas 2D field of 80 plankton particles drifting upward like marine snow (wrap at top), ~1/3 accent-colored with a cheap two-disc halo (no canvas `shadowBlur`), the rest neutral haze. Particles are fluidly displaced away from the cursor path: each holds a persistent offset eased toward `pointerPush2D` output via `relaxToward` (exponential, never overshoots), so the field flows around the pointer instead of snapping. Colors are read from the live theme tokens and re-read on `studify:theme-wave-end`; the rAF loop pauses on `visibilitychange` and during the theme wave (same events the hero uses); the whole component returns `null` under `prefers-reduced-motion`. Pure + tested: `riseWrap`, `wobbleOffset`, `pointerPush2D`, `relaxToward`.
- `GlowCard` (`src/components/ui/glow-card.tsx`) â€” the dashboard's card physics in one client wrapper around `Card`: a cursor-tracking bioluminescent border (radial accent gradient positioned by `--glow-x`/`--glow-y` CSS vars set directly on the element per pointermove â€” zero re-renders â€” masked to a 1px ring via mask-composite), a squishy tilt toward the pointer (`tiltFromPointer`, pure + tested, clamped Â±5Â°, high-damping springs so it settles with one organic wobble), and a click ripple (expanding accent-glow ring clipped to the card's corners, `AnimatePresence`-cleaned). Tilt + ripple skip under `prefers-reduced-motion`; the glow stays (direct cursor feedback, not autonomous motion). Applied to the dashboard home quick-access cards, all `StatTile`s, and the Analytics chart + Study coach cards (replacing their old hover-lift), so "Get insights" clicks ripple through the coach card.
- **Magnetic sidebar nav** (`sidebar.tsx`): each nav item sits in a `MagneticItem` springing toward a nearby cursor â€” the whole nav column is the listening area, `magneticOffset` (pure + tested) is zero at the item center *and* at the proximity boundary (peaking at 5px halfway), so there's no jump when the cursor crosses the radius; disabled under `prefers-reduced-motion`.
- **`PageEnter` propulsion stroke**: entrance upgraded from a flat easeOut tween to an underdamped spring on y/scale (0.97 â†’ slight overshoot â†’ settle: the jellyfish contraction) with opacity/blur on fast tweens; still settles well under half a second.
- `TentacleLoader` (`src/components/ui/tentacle-loader.tsx`): loading states are three thin glowing accent-gradient strands waving like tentacles (`motion.path` `d` keyframes via `tentaclePath`, pure + tested, staggered), `role="status"` with a visible label; static strands under `prefers-reduced-motion`. Wired into Analytics (initial load + insights fetch) and the Notes upload zone.

**Readability/perf/premium fixes (2026-07-17, second pass, per user feedback):**
- **GlowCard mask bug fixed**: the border-glow ring's Tailwind arbitrary `[mask:â€¦] [mask-composite:exclude]` classes silently fail to compose in Chrome, so the full radial gradient painted across the card face â€” a huge accent blob that made text unreadable. Now uses the exact inline `WebkitMask` + `WebkitMaskComposite: "xor"` + `maskComposite: "exclude"` pattern proven by `BorderBeam`. **Never use class-based mask-composite for ring masks in this codebase.** Ripple also changed from a filled disc to a thin expanding ring at half opacity so content stays readable while it passes.
- **Navigation speed**: `PageEnter` no longer animates `filter: blur` (it forced a full-page repaint every frame of every route change) â€” opacity + transform only, all compositor. The dashboard shell dropped its full-viewport `backdrop-blur-xl` (light mode) â€” with a live canvas behind it that meant continuous full-screen blur passes; the translucent tint alone keeps the glassy look, and the sticky header went `backdrop-blur-md` â†’ `-sm`. The plankton canvas is throttled to ~30fps (imperceptible at marine-snow speeds) and the silhouette is smaller (52vmin, blur-2xl, `will-change-transform`). Remaining dev-mode slowness on first visit to a route is Turbopack compilation, not runtime â€” production (`npm run build && npm start`) doesn't have it.
- **Sidebar is now a collapsible premium rail** (`sidebar.tsx`): wider (256px), each item has a glass icon chip (active chip sits on the accent gradient with a bioluminescent halo), and a `PanelLeftClose/Open` toggle collapses it to an 84px icon rail (spring width animation, state persisted in `localStorage` `studify:sidebar-collapsed`, read after mount to avoid hydration mismatch; links keep `aria-label` + `title` when collapsed). Magnetic items + sliding pill unchanged. Tests cover collapse/expand and persistence.
- **ActivityChart premium pass**: per-series vertical gradient fills of the `--chart-*` tokens, soft rounded caps on every stacked segment (rounding only the top series leaves square days wherever it's zero), grid/axis lines moved from `--color-border` (invisible on the light card) to `--color-muted-foreground` at 0.3 opacity, horizontal grid only, no tick lines, glass tooltip (translucent popover + accent-glow shadow), circle legend markers.
- **Clerk phone number**: the profile's phone section is hidden via `UserButton` `userProfileProps.appearance.elements.profileSection__phoneNumbers: "hidden"` â€” disabling it for real requires Clerk Dashboard â†’ User & Authentication â†’ Contact information.
- **Notes stuck on "Processing"** — three stacked root causes, all fixed (2026-07-17 evening, verified end-to-end with live uploads going processing → ready → indexed):
  1. The Inngest Dev Server wasn't running locally. New script: `npm run dev:inngest`; run it in a second terminal alongside `npm run dev`.
  2. `.env.local` sets `INNGEST_EVENT_KEY`, which made the SDK send events to Inngest Cloud even in dev — the local dev server never saw them. The client now sets `isDev: NODE_ENV === "development"` (`src/inngest/client.ts`), routing dev events to localhost:8288 while production still uses the cloud keys.
  3. **Clerk middleware was protecting `/api/inngest`** (`src/proxy.ts`), redirecting Inngest's server-to-server register/execute calls to the sign-in page — zero functions registered, zero runs, in every environment including production. The route is now public; it authenticates callers itself via `INNGEST_SIGNING_KEY` signatures.
  4. (Surfaced once runs actually executed) PDF extraction crashed under Turbopack: pdfjs' `pdf.worker.mjs` isn't resolvable from the bundle ("Setting up fake worker failed"). `next.config.ts` now lists `pdf-parse`/`pdfjs-dist`/`pdf-to-img`/`tesseract.js` in `serverExternalPackages` so they load from node_modules with their worker/data files intact.
  - Stuck notes can be re-triggered without re-uploading by POSTing to the local dev server: `POST http://localhost:8288/e/dev` with `{"name":"note/uploaded","data":{"noteId":"<id>"}}`.
- **Email+password sign-in fails while username+password works**: not a code issue — the Clerk instance's identifier config. In Clerk Dashboard → Configure → Email, phone, username, enable **Email address** as a sign-in identifier (username is currently the only one enabled).

**Readability/premium fixes (2026-07-17, third pass, per user feedback):**
- **ActivityChart binds to the RAW `--chart-1..4` tokens** — the Tailwind-generated `--color-chart-*` alias chain resolved to gray/white in dark mode, washing the bars out. Also: foreground-tinted axis ticks at 12px (the muted ticks were near-invisible on the light card), a crisp opaque 13px tooltip with uniform popover-foreground item text (recharts can't derive item colors from gradient fills — it fell back to unreadable gray), and a foreground-colored legend.
- **Backdrop on every page**: the dashboard shell gained `isolate`, pinning the -z-10 fixed layers (aurora + abyss) above the shell's own background in both themes — without it the opaque dark background could swallow them. A third bottom-left `Spotlight` fills the dead corner under short pages, and the plankton field is denser and brighter (110 particles, alpha 0.2–0.6, 45% accent share, larger radii).
- **Sidebar collapsed rail tooltips**: custom rounded glass tooltip (popover tokens, accent-glow shadow) instead of the browser's sharp-cornered native `title` box; the nav dropped `overflow-hidden` so tooltips aren't clipped (nothing overflows the rail — collapsed labels are unmounted).
- **BorderBeam**: new `duration` prop, default slowed 3s → 7s, and a longer comet tail (~70° accent build-up ending in a near-white tip).
- **GlowCard `float`/`floatDelay` props**: a slow 5s idle bob (separate transform channel from the tilt springs); the dashboard home cards float staggered 0.7s apart.

---

### Task 1: Cursor-reactive jellyfish swarm (replaces the robot mascot)

**Goal:** Remove `RobotMascot` and replace the hero's cursor interaction with a dark, ambient swarm of ~150 tiny glass jellyfish that drift continuously, get repelled by the cursor, and only light up near a cursor-bound point light.

**Architecture:** A new `JellyfishSwarm` component (`src/components/marketing/jellyfish-swarm.tsx`) renders one `InstancedMesh` inside `ScrollHeroScene`'s existing `<Canvas>`. Each frame, `useFrame` projects the R3F-tracked pointer (`state.pointer`) onto a fixed-depth plane to get one 3D cursor point, then for every instance computes a drift offset (pure function) plus a repulsion displacement (pure function) and writes the result directly into the instance's transform matrix via a single reused `Object3D` â€” no React state, no per-instance components. A `PointLight` is bound to the same cursor point each frame. The scene's ambient/point lights are dimmed so the swarm is mostly dark except near the cursor light.

**Task-specific constraints** (in addition to the Global Constraints above):
- Instance count: 150 (`SWARM_COUNT`).
- Rendering approach: one `InstancedMesh` + per-instance `Object3D` matrix mutation in `useFrame`, written via `mesh.setMatrixAt` / `instanceMatrix.needsUpdate = true`. No custom `ShaderMaterial`/GLSL vertex shader.
- Instance material: `MeshPhysicalMaterial` with `transmission`/`roughness`/`thickness`/low `opacity` (not `MeshTransmissionMaterial`, which is too expensive per-instance at this count).
- Cursor mapping: project the pointer onto a single fixed-depth plane once per frame (not per-instance, not per-depth-layer).
- The main jellyfish (`Jellyfish`) and its existing pointer-tilt behavior are unchanged.
- `JellyfishSwarm` is only reachable via `ScrollHeroScene`'s normal-motion branch; the existing `prefersReducedMotion` early-return to `ReducedMotionFallback` already keeps it out of the reduced-motion path â€” no extra check needed inside the component itself.
- Pure per-instance math (`computeDrift`, `computeRepulsion`) must be exported and unit-tested; the `useFrame` loop and `InstancedMesh` JSX wiring are not unit-tested, matching how `Jellyfish`'s `useFrame` isn't tested today.

#### Task 1.1: Remove the robot mascot

**Files:**
- Delete: `src/components/marketing/robot-mascot.tsx`
- Delete: `src/components/marketing/robot-mascot.test.tsx`
- Modify: `src/components/marketing/marketing-page.tsx`

**Interfaces:**
- Consumes: nothing from other tasks.
- Produces: nothing later tasks depend on (this is a pure removal).

- [ ] **Step 1: Remove the import and usage from `marketing-page.tsx`**

Read the current file first, then remove the `RobotMascot` import (`import { RobotMascot } from "@/components/marketing/robot-mascot";`) and the `<RobotMascot />` line near the end of the returned JSX. Leave everything else in the file unchanged.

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

#### Task 1.2: Pure drift and repulsion math, with tests

**Files:**
- Create: `src/components/marketing/jellyfish-swarm.tsx`
- Create: `src/components/marketing/jellyfish-swarm.test.tsx`

**Interfaces:**
- Consumes: nothing from other tasks.
- Produces:
  - `type Vector3Like = { x: number; y: number; z: number }` â€” exported from `jellyfish-swarm.tsx`.
  - `export function computeDrift(home: Vector3Like, t: number, phase: number, speed: number, driftRadius: number): Vector3Like`
  - `export function computeRepulsion(position: Vector3Like, cursor: Vector3Like, radius: number, strength: number): Vector3Like` â€” returns a **displacement to add** to `position` (zero vector when `position` is at or beyond `radius` from `cursor`, or exactly at `cursor`).
  - Task 1.3 imports both of these plus `Vector3Like` from this file.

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
Expected: FAIL â€” `jellyfish-swarm.tsx` doesn't exist yet (module not found).

- [ ] **Step 3: Implement the pure math functions**

Create `src/components/marketing/jellyfish-swarm.tsx`:

```tsx
export type Vector3Like = { x: number; y: number; z: number };

/**
 * A gentle, bounded, periodic wander around `home`, desynced across
 * instances via `phase`. Each axis uses a different frequency multiplier so
 * the path isn't a flat circle/line â€” it reads as an organic drift.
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

#### Task 1.3: `JellyfishSwarm` R3F component

**Files:**
- Modify: `src/components/marketing/jellyfish-swarm.tsx` (append the component below the Task 1.2 functions)

**Interfaces:**
- Consumes: `Vector3Like`, `computeDrift`, `computeRepulsion` from Task 1.2 (same file).
- Produces: `export function JellyfishSwarm({ accentFrom, accentTo }: { accentFrom: string; accentTo: string }): JSX.Element` â€” Task 1.4 imports this and renders `<JellyfishSwarm accentFrom={from} accentTo={to} />` inside `ScrollHeroScene`'s `<Canvas>`, reusing the `from`/`to` accent strings `ScrollHeroScene` already computes via `resolveAccentColors`.

**Design notes for the implementer:**
- The cursor's screen position is read from React Three Fiber's own per-frame `state.pointer` (normalized device coordinates, -1..1, automatically tracked by the `Canvas` from real pointer/touch events) â€” do **not** add a second manual pointer listener; R3F already provides this for free to any component under the `Canvas`. (This is a different pointer source than the manual `pointer` ref `ScrollHeroScene` maintains for `Jellyfish`'s tilt â€” the two are independent and both are fine to keep.)
- Project that pointer onto a fixed-depth plane (`z = CURSOR_PLANE_Z`) once per frame using a reused `THREE.Raycaster` and `THREE.Plane`, to get one `THREE.Vector3` cursor point shared by every instance and the light.
- Generate the 150 instances' home positions/phases/speeds/scales once via `useMemo` (empty deps) â€” never regenerate per frame.
- Mutate a single reused `THREE.Object3D` ("dummy") per instance per frame, writing its computed matrix into the `InstancedMesh` via `setMatrixAt`, then flip `instanceMatrix.needsUpdate = true` once after the loop.

- [ ] **Step 1: Append the component to `jellyfish-swarm.tsx`**

Add these imports to the top of `src/components/marketing/jellyfish-swarm.tsx` (above the `Vector3Like` type from Task 1.2):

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
// Matches the main jellyfish's bell squash ratio (see Jellyfish in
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
Expected: all tests still pass (this step adds no new tests â€” the component itself isn't unit-tested per this task's constraints â€” but must not break existing ones).

- [ ] **Step 4: Commit**

```bash
git add src/components/marketing/jellyfish-swarm.tsx
git commit -m "$(cat <<'EOF'
feat: add JellyfishSwarm instanced-mesh component

EOF
)"
```

#### Task 1.4: Wire the swarm into the scene and dim ambient lighting

**Files:**
- Modify: `src/components/marketing/scroll-hero-scene.tsx` (imports, and the `<Canvas>` body's lights + child list)

**Interfaces:**
- Consumes: `JellyfishSwarm` from Task 1.3 (`@/components/marketing/jellyfish-swarm`).
- Produces: nothing further (this is the final integration step for Task 1).

- [ ] **Step 1: Add the import**

In `src/components/marketing/scroll-hero-scene.tsx`, add this line to the import block (alongside the existing `@/components/...` imports):

```tsx
import { JellyfishSwarm } from "@/components/marketing/jellyfish-swarm";
```

- [ ] **Step 2: Dim the scene's ambient/point lights and mount the swarm**

Read the current `<Canvas>` block first and locate the `ambientLight`/`pointLight`/`Suspense` lines. Lower the three light intensities substantially and add `<JellyfishSwarm accentFrom={from} accentTo={to} />` as a sibling of `Jellyfish` inside the `<Suspense>` block:

```tsx
{/* Kept dim on purpose: the jellyfish swarm below should mostly read
    as dark silhouettes, lighting up only near the cursor's point
    light (see JellyfishSwarm). The main jellyfish stays visible via
    its own MeshTransmissionMaterial emissive glow. */}
<ambientLight intensity={0.15} />
<pointLight position={[5, 5, 5]} intensity={0.35} color={to} />
<pointLight position={[-5, -3, 2]} intensity={0.25} color={from} />
<Suspense fallback={<LoadingPlaceholder />}>
  <Jellyfish scrollYProgress={scrollYProgress} pointer={pointer} />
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

This step has no automated pass/fail â€” note any tuning needed (e.g. `REPULSION_STRENGTH`, `CURSOR_LIGHT_INTENSITY`, light dimming amounts) as follow-up adjustments to the constants at the top of `jellyfish-swarm.tsx` / the light intensities in `scroll-hero-scene.tsx`.

- [ ] **Step 5: Commit**

```bash
git add src/components/marketing/scroll-hero-scene.tsx
git commit -m "$(cat <<'EOF'
feat: mount jellyfish swarm in hero scene, dim ambient lighting

EOF
)"
```

---

### Task 2: Auth screen polish â€” glassmorphism Clerk widgets matching the landing page

**Goal:** `/sign-in` and `/sign-up` currently render Clerk's stock widget in a plain centered `div` â€” generic, not on-brand. Make them match the landing page's premium dark glassmorphism look: a tinted/colored spotlight, a `BorderBeam`-ringed glass card, Clerk's own internals restyled via its `appearance` prop (transparent/blurred card, light text, translucent borders), and the exact same accent gradient on primary buttons as the landing page's `ShimmerButton`.

**Files:**
- Create: `src/app/(auth)/layout.tsx`
- Modify: `src/app/(auth)/sign-in/[[...sign-in]]/page.tsx`
- Modify: `src/app/(auth)/sign-up/[[...sign-up]]/page.tsx`

**Interfaces:**
- Consumes: `Spotlight` (`src/components/aceternity/spotlight.tsx`, already exists â€” its glow color already comes from the `--color-accent-from`/`--color-accent-to` CSS variables in `src/app/globals.css`, the same tokens the landing page's hero/cards use, so "matching the bioluminescence of the landing page" is a matter of *not washing that color out* via opacity/size, not picking a new color), `BorderBeam` (`src/components/magicui/border-beam.tsx`, already exists â€” used by the feature-card carousel in `scroll-hero-scene.tsx`, requires a `relative` parent with a border radius).

- [ ] **Step 1: Implement the shared auth layout with a stronger, on-brand spotlight**

`Spotlight`'s default classes are `opacity-20 dark:opacity-30` â€” visible but subtle, tuned for sitting *behind* a lot of hero content. On an auth screen with much less on top of it, that same opacity reads closer to a dim white haze than a deliberate peach/pink glow. `cn()` (tailwind-merge) lets a later `className` override an earlier conflicting utility, so bump the opacity (and size, since there's no hero copy to fill the space) at the call site rather than changing the shared component:

```tsx
// src/app/(auth)/layout.tsx
import { Spotlight } from "@/components/aceternity/spotlight";
import Link from "next/link";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden px-4">
      <Spotlight className="left-1/2 top-[-15rem] h-280 w-280 -translate-x-1/2 opacity-40 dark:opacity-50" />
      <Link href="/" className="absolute left-6 top-6 text-lg font-semibold">
        Studify
      </Link>
      {children}
    </div>
  );
}
```

- [ ] **Step 2: Wrap each Clerk widget in a `BorderBeam`-ringed glass card and apply the glassmorphism `appearance` prop**

Both pages get the same treatment: a `relative` rounded container (for `BorderBeam` to ring) with a translucent/blurred background, and Clerk's `appearance.elements` overridden so the widget's own internals â€” not just the container around it â€” read as part of the same glass card instead of a plain white/default Clerk box floating inside it.

```tsx
// src/app/(auth)/sign-in/[[...sign-in]]/page.tsx
import { SignIn } from "@clerk/nextjs";
import { BorderBeam } from "@/components/magicui/border-beam";

const clerkAppearance = {
  elements: {
    rootBox: "w-full",
    cardBox: "bg-transparent shadow-none",
    card: "bg-transparent shadow-none",
    headerTitle: "text-foreground",
    headerSubtitle: "text-muted-foreground",
    socialButtonsBlockButton: "border border-border text-foreground hover:bg-accent/50",
    socialButtonsBlockButtonText: "text-foreground",
    dividerLine: "bg-border",
    dividerText: "text-muted-foreground",
    formFieldLabel: "text-foreground",
    formFieldInput: "border border-border bg-input/30 text-foreground placeholder:text-muted-foreground focus:border-ring",
    formButtonPrimary:
      "bg-[linear-gradient(90deg,var(--color-accent-from),var(--color-accent-to))] text-white shadow-none hover:opacity-90",
    footerActionText: "text-muted-foreground",
    footerActionLink: "text-foreground hover:underline",
    identityPreviewText: "text-foreground",
    identityPreviewEditButton: "text-foreground",
  },
};

export default function SignInPage() {
  return (
    <div className="relative w-full max-w-md overflow-hidden rounded-3xl border border-border bg-card/60 p-8 backdrop-blur-md">
      <SignIn appearance={clerkAppearance} />
      <BorderBeam />
    </div>
  );
}
```

```tsx
// src/app/(auth)/sign-up/[[...sign-up]]/page.tsx
import { SignUp } from "@clerk/nextjs";
import { BorderBeam } from "@/components/magicui/border-beam";

const clerkAppearance = {
  elements: {
    rootBox: "w-full",
    cardBox: "bg-transparent shadow-none",
    card: "bg-transparent shadow-none",
    headerTitle: "text-foreground",
    headerSubtitle: "text-muted-foreground",
    socialButtonsBlockButton: "border border-border text-foreground hover:bg-accent/50",
    socialButtonsBlockButtonText: "text-foreground",
    dividerLine: "bg-border",
    dividerText: "text-muted-foreground",
    formFieldLabel: "text-foreground",
    formFieldInput: "border border-border bg-input/30 text-foreground placeholder:text-muted-foreground focus:border-ring",
    formButtonPrimary:
      "bg-[linear-gradient(90deg,var(--color-accent-from),var(--color-accent-to))] text-white shadow-none hover:opacity-90",
    footerActionText: "text-muted-foreground",
    footerActionLink: "text-foreground hover:underline",
    identityPreviewText: "text-foreground",
    identityPreviewEditButton: "text-foreground",
  },
};

export default function SignUpPage() {
  return (
    <div className="relative w-full max-w-md overflow-hidden rounded-3xl border border-border bg-card/60 p-8 backdrop-blur-md">
      <SignUp appearance={clerkAppearance} />
      <BorderBeam />
    </div>
  );
}
```

Note on the `formButtonPrimary` gradient: this is the exact same class string as `ShimmerButton`'s background (`src/components/magicui/shimmer-button.tsx`) â€” copy it verbatim so the two stay in sync if the accent tokens ever change, rather than re-deriving the gradient by hand.

Note on theme-awareness: the card container and every `clerkAppearance.elements` color use this project's existing semantic shadcn tokens (`bg-card`, `border-border`, `text-foreground`, `text-muted-foreground`, `bg-input`, `focus:border-ring`, `hover:bg-accent/50`) instead of fixed `white`/`gray`/`black` values â€” those tokens already have distinct light and dark definitions in `src/app/globals.css`, so the card automatically reads as a light glass card in light mode and a dark glass card in dark mode with zero extra `dark:` variants needed. (An earlier pass used fixed `bg-black/20`/`text-white` values that looked fine in dark mode but never adapted to light mode; this was corrected after a user decision to make the card theme-aware rather than always-dark.) Only `formButtonPrimary` keeps its own explicit gradient/`text-white` â€” that's intentional brand-consistency with `ShimmerButton`, not a light/dark gap, since the accent gradient is saturated enough that white text stays legible on it in both themes.

- [ ] **Step 3: Manual verification**

Run: `npm run dev`, visit `/sign-in` and `/sign-up`. Confirm: the spotlight glow is clearly peach/pink, not a white haze; a `BorderBeam` visibly traces the card's rounded corners; the card background is transparent/blurred glass, not Clerk's default plain card; all Clerk-rendered text (title, subtitle, field labels, input text, footer links) is legible against the card background in both themes; input borders are subtle and translucent, not Clerk's default harsh borders; the primary "Continue"/"Sign in" button uses the same orange/peach gradient as the landing page's "Get started" button. Explicitly check both dark and light mode â€” confirm the card visibly reads as glass in each, not fixed to one theme.

- [ ] **Step 4: Run the full suite and build**

Run: `npm test && npm run build`
Expected: all tests pass, build succeeds.

- [ ] **Step 5: Commit**

```bash
git add src/app/\(auth\)
git commit -m "feat: restyle auth screens with glassmorphism Clerk appearance and BorderBeam"
```

---

### Task 3: Premium dashboard experience â€” COMPLETED (scope upgraded per user decision 2026-07-17)

> Originally specced as a "restrained visual pass" (active-route highlight + gradient wordmark only), then upgraded to a full premium treatment when the user asked for the dashboard to match the landing page's energy â€” explicitly superseding the old restraint rule in Global Constraints. What shipped:

- **Sidebar** (`src/components/layout/sidebar.tsx`, now a client component): "Studify" `AnimatedGradientText` wordmark linking to `/dashboard`; active-route detection via `usePathname` with `aria-current="page"`; a framer-motion **`layoutId` sliding pill** that springs between nav items on route change (static fallback under `prefers-reduced-motion`); an accent-gradient tick marking the active item; icon scale micro-interaction on hover; sidebar tokens (`bg-sidebar/70`, `border-sidebar-border`). Tests in `sidebar.test.tsx` cover link presence, active `aria-current`, and the wordmark (with `next/navigation` mocked).
- **Shell** (`src/app/(dashboard)/layout.tsx`): two low-opacity `Spotlight` glows anchor opposite corners as a zero-motion-cost ambient aurora (the landing page's color DNA); the header is sticky with `bg-background/60 backdrop-blur-md`; main content is centered at `max-w-6xl` and wrapped in `PageEnter`.
- **`PageEnter`** (`src/components/layout/page-enter.tsx`): every dashboard page rises in with a fast (0.45s) fade + lift + blur dissolve, re-triggered per navigation (keyed by pathname), with a `prefers-reduced-motion` passthrough. Content-presence test in `page-enter.test.tsx`.
- **Dashboard home** (`src/app/(dashboard)/dashboard/page.tsx`): the bare "Welcome back" heading became a gradient greeting plus a grid of quick-access cards for all five sections â€” each with an icon, blurb, hover lift, accent-gradient top hairline, and a soft accent-glow wash on hover.

---

### Task 4: Animated streak counter on Analytics â€” COMPLETED

`NumberTicker` (`src/components/magicui/number-ticker.tsx`) built per the original spec: the target integer is server-rendered as initial content (no 0-then-count flash; tests and crawlers see the real value) and a framer-motion spring rewrites `textContent` client-side as an enhancement. Tests in `number-ticker.test.tsx`. Wired into `StatTile` (`src/components/analytics/stat-tile.tsx`) for **all** plain-count stats on Analytics (streaks included; byte values stay formatted strings) â€” StatTile also gained the hover lift + accent-gradient hairline treatment matching the dashboard cards.

---

### Task 5: SEO metadata and social preview

**Files:**
- Modify: `src/app/layout.tsx`
- Create: `public/og-image.png`

**Interfaces:** None (metadata-only change).

- [ ] **Step 1: Source the OG image**

Generate or source an on-brand image (dark background, "Studify" wordmark in the magentaâ†’orange accent gradient, matching the `Spotlight`/`AnimatedGradientText` mood) and save it as `public/og-image.png`.

- [ ] **Step 2: Expand metadata**

```tsx
// src/app/layout.tsx (metadata export â€” replace the existing minimal metadata object)
export const metadata: Metadata = {
  metadataBase: new URL("https://studify.app"),
  title: {
    default: "Studify â€” Your AI-powered study companion",
    template: "%s Â· Studify",
  },
  description:
    "Studify turns your own notes into grounded AI chat, summaries, and quizzes â€” study smarter, not harder.",
  openGraph: {
    title: "Studify â€” Your AI-powered study companion",
    description:
      "Studify turns your own notes into grounded AI chat, summaries, and quizzes â€” study smarter, not harder.",
    url: "https://studify.app",
    siteName: "Studify",
    images: ["/og-image.png"],
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "Studify â€” Your AI-powered study companion",
    description:
      "Studify turns your own notes into grounded AI chat, summaries, and quizzes â€” study smarter, not harder.",
    images: ["/og-image.png"],
  },
};
```

Replace `https://studify.app` with the project's actual production domain if it differs â€” check Vercel project settings or ask before assuming.

- [ ] **Step 3: Run the full suite and build**

Run: `npm test && npm run build`
Expected: all tests pass, build succeeds.

- [ ] **Step 4: Commit**

```bash
git add src/app/layout.tsx public/og-image.png
git commit -m "feat: add SEO/OG metadata and social preview image"
```

---

### Task 6: Inner-page premium pass â€” COMPLETED (2026-07-17)

All five inner pages now carry the same design language (theme tokens only, fast/functional motion, styling-only â€” no data-flow changes). What shipped:

- **Notes**: the upload block is a full-width drag-and-drop `<label>` zone (dashed border that turns accent on hover/drag, `UploadCloud` icon, radial accent glow, drop + click both upload); list rows are `Card`s with an icon chip, hover lift + accent hairline, and a staggered framer-motion entrance (skipped under `prefers-reduced-motion`); empty state is an icon + copy glow card.
- **Chat**: conversation items are hover cards (border/bg on hover, delete button revealed on hover/focus) with an accent-gradient left tick + `aria-current` on the active one; user bubbles keep the accent gradient (now with a soft accent-glow shadow, `rounded-br-md` corner tuck), assistant bubbles are glass (`bg-card/70` + border + blur); the composer is a rounded glass bar (`focus-within` accent border) with an accent-gradient send button + `SendHorizontal` icon.
- **Summaries / Quizzes**: the generate section is a glow `Card` with `BorderBeam`, an icon-labeled header, and gradient pill buttons per ready note (inline "all caught up" copy when none remain); list cards get hover lift + hairline; empty states are icon + copy glow cards. The quiz taker's options get accent hover/selected states (`border-accent-from` + `bg-accent`), and the score card shows the percentage as `AnimatedGradientText` with a `BorderBeam`.
- **Analytics**: the activity chart and "Study coach" cards get the StatTile treatment (hover lift, accent hairline, `BorderBeam`); chart series colors moved from hardcoded green/yellow hex to the `--chart-1..4` theme tokens, now defined per theme in `globals.css` as the two brand accents plus teal (`#0d9488`/`#2dd4bf`) and indigo (`#6366f1`/`#818cf8`) â€” the old orangeâ†”yellow pair failed colorblind-separation and contrast validation, the new set passes in both modes; recharts tooltip/axes/grid restyled with popover/border/muted tokens and stacked segments separated by a background-colored hairline stroke.

---

## Definition of done for this phase

- `/` renders the Bold & Premium marketing landing page for unauthenticated visitors, and redirects straight to `/dashboard` for signed-in users.
- The landing page hero is a scroll-driven, cursor-reactive WebGL 3D scene (glass jellyfish + orbiting feature-card carousel), with a jellyfish swarm as the cursor interaction instead of the robot mascot (Task 1).
- `/sign-in` and `/sign-up` render Clerk's widgets inside a shared spotlight-treated auth layout with a wordmark linking home (Task 2).
- The dashboard matches the landing page's premium feel (Task 3, completed at upgraded scope): ambient aurora shell, glass header, spring-pill sidebar navigation with active-route highlighting and gradient wordmark, per-page entrance animation, and a quick-access card home. âœ…
- Analytics stats animate via `NumberTicker` in the upgraded `StatTile` (Task 4). âœ…
- Root layout metadata includes OpenGraph/Twitter card data and a social preview image on-brand with the accent gradient (Task 5).
- Both dark and light mode manually checked on every surface touched by this plan.
- `npm test` and `npm run build` both pass with zero failures.
- Every task is committed separately.

**This is the final phase (7 of 7) and the single plan file for all landing/marketing/3D-hero-scene work going forward.** When further UI enhancements happen outside this plan's tasks, update the "Current state" section above to match rather than letting it drift stale â€” don't create a separate plan doc for iteration on this scene.
