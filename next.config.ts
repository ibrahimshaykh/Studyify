import type { NextConfig } from "next";

/**
 * Everything tesseract.js's Node worker thread requires at runtime: its own sources, every build of the
 * WASM core (its Node getCore picks one by CPU features and, through a library quirk, ignores the engine
 * mode, so the non-LSTM builds load too), and the worker script's dependencies.
 */
const TESSERACT_WORKER_FILES = [
  "./node_modules/tesseract.js/package.json",
  "./node_modules/tesseract.js/src/**/*",
  "./node_modules/tesseract.js-core/package.json",
  "./node_modules/tesseract.js-core/tesseract-core*",
  "./node_modules/bmp-js/**/*",
  "./node_modules/idb-keyval/**/*",
  "./node_modules/is-url/**/*",
  "./node_modules/node-fetch/**/*",
  "./node_modules/whatwg-url/**/*",
  "./node_modules/tr46/**/*",
  "./node_modules/webidl-conversions/**/*",
  "./node_modules/regenerator-runtime/**/*",
  "./node_modules/wasm-feature-detect/**/*",
  "./node_modules/zlibjs/**/*",
];

const nextConfig: NextConfig = {
  // These packages load worker/data files from their own node_modules paths
  // at runtime (pdfjs' pdf.worker.mjs, tesseract's language workers).
  // Bundling them breaks those lookups -- PDF extraction died with "Setting
  // up fake worker failed: Cannot find module '...pdf.worker.mjs'" -- so
  // they run as plain Node dependencies instead.
  // @napi-rs/canvas supplies the DOM globals (DOMMatrix etc.) pdfjs expects
  // when running on a server -- without it the pdf path crashed on Vercel.
  serverExternalPackages: [
    "pdf-parse",
    "pdfjs-dist",
    "pdf-to-img",
    "tesseract.js",
    "@napi-rs/canvas",
  ],

  // pdfjs and tesseract.js load their worker files dynamically; force-include
  // them for the Inngest route, which runs extraction and OCR. Tesseract's
  // worker thread starts from a computed path, so the tracer missed the
  // worker script's own requires: in production every image note hung on
  // "Reading…" with "Cannot find module '..'" from worker-script/node/index.js.
  outputFileTracingIncludes: {
    "/api/inngest": [
      "./node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs",
      ...TESSERACT_WORKER_FILES,
    ],
  },

  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=()",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
