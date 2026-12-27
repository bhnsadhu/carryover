"use client";

import { useEffect } from "react";

/** Lets each part of a section arrive once, as it comes into view. The styles are in site.css. */
export function Reveals() {
  useEffect(() => {
    document.documentElement.dataset.live = "";
    const watcher = new IntersectionObserver(
      (entries) => {
        for (const { isIntersecting, target } of entries) {
          if (!isIntersecting) continue;
          (target as HTMLElement).dataset.in = "";
          watcher.unobserve(target);
        }
      },
      { rootMargin: "0px 0px -10% 0px" },
    );
    for (const element of document.querySelectorAll("[data-reveal]")) watcher.observe(element);
    return () => watcher.disconnect();
  }, []);
  return null;
}
