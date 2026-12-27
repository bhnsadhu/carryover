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
      {
        userAgent: "*",
        // The pictures carry a version after a question mark, so the last rule below would hide them from link previews.
        allow: ["/", "/opengraph-image.png", "/icon.svg", "/apple-icon.png"],
        disallow: ["/api/", "/app$", "/app/", "/*?*"],
      },
    ],
    sitemap: `${SITE.url}/sitemap.xml`,
  };
}
