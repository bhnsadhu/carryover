import type { ReactNode } from "react";
import { SiteFooter, SiteHeader } from "../../site/chrome.tsx";
import { Reveals } from "../../site/reveals.tsx";
import "../../ui/ui.css";
import "./site.css";

/**
 * Runs before the first paint. Parts of the page only start out hidden once this has run, and
 * they all come back if the rest of the scripts never arrive.
 */
const ARRIVALS = "(r=>{r.classList.add('js');setTimeout(()=>'live'in r.dataset||r.classList.remove('js'),5000)})(document.documentElement)";

export default function SiteLayout({ children }: { children: ReactNode }) {
  return (
    <div className="site" id="top">
      <script dangerouslySetInnerHTML={{ __html: ARRIVALS }} />
      <SiteHeader />
      <main>{children}</main>
      <SiteFooter />
      <Reveals />
    </div>
  );
}
