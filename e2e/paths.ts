import path from "node:path";

export const E2E_DIR = __dirname;
export const AUTH_DIR = path.join(E2E_DIR, ".auth");
export const STORAGE_STATE = path.join(AUTH_DIR, "user.json");
/** Ids of everything this run created (notes, conversations), read by the cleanup teardown. */
export const RUN_STATE = path.join(AUTH_DIR, "run-state.json");
export const GENERATED_DIR = path.join(E2E_DIR, ".generated");
/** Not committed: screenshots for the controller's visual review. */
export const SCREENS_DIR = path.resolve(E2E_DIR, "../.superpowers/sdd/screens");

/** Upload fixture file names (also the note titles); the `e2e-` prefix marks them as test data. */
export const FIXTURE_FILES = {
  pdf: "e2e-cell-biology.pdf",
  pptx: "e2e-plant-physiology.pptx",
  docx: "e2e-plate-tectonics.docx",
  txt: "e2e-silk-road.txt",
  csv: "e2e-chemistry-elements.csv",
  png: "e2e-volcano-facts.png",
} as const;

export type FixtureKind = keyof typeof FIXTURE_FILES;

/** The note title the app gives an uploaded file: its name without the final extension. */
export const noteTitleOf = (fileName: string): string => fileName.replace(/\.[^.]+$/, "");
/** Titles of every file fixture, as the app stores them. */
export const FIXTURE_TITLES: string[] = Object.values(FIXTURE_FILES).map(noteTitleOf);

// A short, stable article (~5 KB of text, a handful of chunks). The full English article was ~195 chunks,
// about 200 embeddings per run on the free tier for one page.
export const WIKI_URL = "https://simple.wikipedia.org/wiki/Mitochondria";
export const BLOCKED_URL = "http://127.0.0.1:3000";
