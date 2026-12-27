"use client";

import { type ReactNode, useEffect, useState } from "react";

/**
 * A plain link to Google's sign-in that also passes along the visitor's time zone, which
 * a server can't see. Without JavaScript it still works, and Carryover falls back to UTC.
 */
export function GoogleLink({ className, children, again = false }: { className?: string; children: ReactNode; again?: boolean }) {
  const start = `/api/google/start${again ? "?again=1" : ""}`;
  const [href, setHref] = useState(start);
  useEffect(() => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (zone) setHref(`${start}${again ? "&" : "?"}tz=${encodeURIComponent(zone)}`);
  }, [start, again]);
  return (
    <a className={className} href={href}>
      {children}
    </a>
  );
}
