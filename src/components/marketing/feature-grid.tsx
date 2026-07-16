export const FEATURES = [
  { title: "AI-grounded chat", body: "Ask questions over your own notes and get cited, sourced answers." },
  { title: "Instant summaries", body: "One-click summaries of long documents, exportable to PDF or CSV." },
  { title: "Adaptive quizzes", body: "MCQ and short-answer quizzes generated from what you've uploaded." },
  { title: "Study analytics", body: "Track your streak, activity, and get an AI study coach's take on your progress." },
];

/**
 * Pure scroll-space spacer: the feature cards themselves now render as real
 * 3D objects inside ScrollHeroScene's Canvas (via drei's <Html transform>),
 * physically orbiting the jellyfish rather than a separate 2D DOM overlay.
 * This component only provides the extra document scroll distance for that
 * orbit to play out across, sized to match the window-fraction math in
 * scroll-hero-scene.tsx (FEATURE_SECTION_START/FEATURES.length windows).
 */
export function FeatureGrid() {
  return <div style={{ height: `${FEATURES.length * 180}vh` }} />;
}
