"use client";

import { Wordmark } from "../../ui/pieces.tsx";

/** Shown when the dashboard can't be put together, usually because the database doesn't answer. */
export default function DashboardError({ retry }: { retry: () => void }) {
  return (
    <div className="app" data-ui>
      <header className="app-bar">
        <a href="/" aria-label="Carryover, home page">
          <Wordmark />
        </a>
      </header>
      <main className="app-main app-narrow">
        <section className="panel sign-in">
          <h1>Your dashboard didn’t load</h1>
          <p>Carryover couldn’t reach its own records. The copies on your Google calendar are untouched, and syncing goes on once it can.</p>
          <button type="button" className="btn btn-primary" onClick={() => retry()}>
            Try again
          </button>
        </section>
      </main>
    </div>
  );
}
