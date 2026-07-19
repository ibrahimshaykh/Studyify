import type { NextConfig } from "next";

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
    "@huggingface/transformers",
  ],

  // onnxruntime-node (loaded at runtime by @huggingface/transformers, picking
  // its .so file dynamically based on process.platform/arch) isn't reachable
  // by Next's static import tracing, so it gets dropped from the deployed
  // Lambda -- crashing embeddings with "libonnxruntime.so.1: cannot open
  // shared object file". Force-include it for every route that embeds text.
  outputFileTracingIncludes: {
    "/api/inngest": [
      "./node_modules/onnxruntime-node/bin/**",
      "./node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs",
    ],
    "/api/chat/send": ["./node_modules/onnxruntime-node/bin/**"],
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
