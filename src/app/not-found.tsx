import type { Metadata } from "next";
import { SiteFooter, SiteHeader } from "../site/chrome.tsx";
import "../ui/ui.css";
import "./(site)/site.css";

export const metadata: Metadata = { title: "Page not found", robots: { index: false } };

/** The homepage's sentence with an empty slot, the way it looks after an event is called off. */
export default function NotFound() {
  return (
    <div className="site" id="top">
      <SiteHeader />
      <main className="hero">
        <h1 className="sentence">
          <span className="sentence-line">
            <span className="mask">
              <span>Nothing </span>
            </span>
            <span className="slot" data-gone />
          </span>
          <span className="sentence-line">
            <span className="mask">
              <span>landed here</span>
            </span>
          </span>
        </h1>
        <div className="lost">
          <p className="lead">There is no page at this address. It may have moved, or the link has a typo.</p>
          <a className="button" href="/">
            Go to the homepage
          </a>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
