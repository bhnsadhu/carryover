import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV === "development";

/** For the public pages. The dashboard gets a stricter policy per request in src/proxy.ts. */
const policy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  `connect-src 'self'${isDev ? " ws:" : ""}`,
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const config: NextConfig = {
  poweredByHeader: false,
  // Keeps `next dev` from writing files into the repository.
  agentRules: false,
  experimental: { agentUpgrade: false },
  serverExternalPackages: ["pg", "@electric-sql/pglite"],
  // The in-process database is only for tests and local trials. Left in, it would add 20 MB to every function.
  outputFileTracingExcludes: { "/**": ["./node_modules/@electric-sql/**"] },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "x-content-type-options", value: "nosniff" },
          { key: "referrer-policy", value: "strict-origin-when-cross-origin" },
          { key: "permissions-policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
        ],
      },
      { source: "/((?!app(?:/|$)).*)", headers: [{ key: "content-security-policy", value: policy }] },
    ];
  },
};

export default config;
