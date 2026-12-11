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
  ],

  // pdfjs loads its worker file dynamically; force-include it for the
  // Inngest route, which runs PDF extraction.
  outputFileTracingIncludes: {
    "/api/inngest": ["./node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs"],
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
