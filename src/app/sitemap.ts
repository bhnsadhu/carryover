import type { MetadataRoute } from "next";
import { SITE } from "../web/site.ts";

export default function sitemap(): MetadataRoute.Sitemap {
  return ["/", "/privacy", "/terms"].map((path) => ({ url: new URL(path, SITE.url).toString() }));
}
