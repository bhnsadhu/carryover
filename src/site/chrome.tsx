import type { CSSProperties } from "react";
import { Wordmark } from "../ui/pieces.tsx";
import { GoogleLink } from "../ui/time-zone.tsx";
import { SITE } from "../web/site.ts";

export function SiteHeader() {
  return (
    <header className="site-bar">
      <a href="/" aria-label="Carryover, home page">
        <Wordmark />
      </a>
      <nav aria-label="Main">
        <a href="/#setup">Setup</a>
        <a href="/#questions">Questions</a>
        <a href="/privacy">Privacy</a>
        <a href={SITE.repo}>Code</a>
      </nav>
      <GoogleLink className="button">Connect calendars</GoogleLink>
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className="site-foot">
      <div className="site-foot-top">
        <p>The whole thing is open source. Read how it works, report a problem, or run your own copy.</p>
        <a href="#top">Back to top</a>
      </div>
      <a className="site-foot-line" href={SITE.repo}>
        <span className="mask" data-reveal>
          <span>github.com/</span>
        </span>
        <span className="mask" data-reveal style={{ "--i": 1 } as CSSProperties}>
          <span>bhnsadhu/carryover</span>
        </span>
      </a>
      <div className="site-foot-end">
        <p>Not made by, or connected to, Google or Microsoft.</p>
        <nav aria-label="Small print">
          <a href="/privacy">Privacy</a>
          <a href="/terms">Terms</a>
        </nav>
      </div>
    </footer>
  );
}
