import type { MetadataRoute } from "next";
import { SITE } from "../web/site.ts";

/** Bulk crawlers that would use up a free hosting plan without ever sending a visitor. */
const BLOCKED_BOTS = [
  "GPTBot",
  "meta-externalagent",
  "meta-webindexer",
  "FacebookBot",
  "CCBot",
  "ClaudeBot",
  "anthropic-ai",
  "Bytespider",
  "Amazonbot",
  "Applebot-Extended",
  "Google-Extended",
  "cohere-ai",
  "Diffbot",
  "ImagesiftBot",
  "omgili",
];

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      { userAgent: BLOCKED_BOTS, disallow: "/" },
      { userAgent: "*", allow: "/", disallow: ["/api/", "/app", "/*?*"] },
    ],
    sitemap: `${SITE.url}/sitemap.xml`,
  };
}
