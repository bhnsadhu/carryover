import type { FeedDay, FeedEntry, LatestChange, SourceView } from "./types.ts";

/** The name, broken the way a word is carried over to the next line. */
export function Wordmark() {
  return (
    <p className="wordmark" aria-hidden="true">
      <span>Carry</span>
      <span>
        over
        <i />
      </span>
    </p>
  );
}

interface EventBlockProps {
  /** Ink for what is in Outlook, color for the copy on Google, bare for a copy that is gone. */
  tone: "outlook" | "google" | "gone";
  title: string;
  when: string;
  /** The time it had until just now. */
  before?: string | null;
  isOver?: boolean;
}

export function EventBlock({ tone, title, when, before, isOver = false }: EventBlockProps) {
  return (
    <span className="event" data-tone={tone}>
      <span className="event-title">{title}</span>
      {before && <s className="event-when">{before}</s>}
      {isOver ? <s className="event-when">{when}</s> : <span className="event-when">{when}</span>}
    </span>
  );
}

/** What Google asks a new visitor to allow, in plain words. */
export function Permissions() {
  return (
    <dl className="permissions">
      <div>
        <dt>Your email address</dt>
        <dd>So Carryover knows whose calendar it is looking after.</dd>
      </div>
      <div>
        <dt>Calendars it makes itself</dt>
        <dd>It makes one called Outlook and writes there. Your own calendars stay out of its reach. Google leaves the box for this empty, so check it before you continue.</dd>
      </div>
    </dl>
  );
}

/** The newest change, as the pair of blocks it is: the invite in Outlook and its copy on Google. */
export function Latest({ change }: { change: LatestChange }) {
  const { title, when, before, gone, isOver, at } = change;
  return (
    <section className="latest" aria-labelledby="latest-title">
      <div className="latest-head">
        <h2 id="latest-title">Last carried over</h2>
        <span className="soft">{at}</span>
      </div>
      <div className="latest-pair">
        <figure>
          <EventBlock tone="outlook" title={title} when={when} before={before} isOver={isOver} />
          <figcaption>In Outlook</figcaption>
        </figure>
        <figure>
          {gone ? <EventBlock tone="gone" title="Copy removed" when={gone} /> : <EventBlock tone="google" title={title} when={when} />}
          <figcaption>On Google</figcaption>
        </figure>
      </div>
    </section>
  );
}

export function Feed({ days }: { days: FeedDay[] }) {
  return (
    <div className="feed">
      {days.map(({ label, entries }) => (
        <section key={label} aria-label={label}>
          <h3>{label}</h3>
          <ul>
            {entries.map((entry) => (
              <FeedRow key={entry.id} entry={entry} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function FeedRow({ entry }: { entry: FeedEntry }) {
  const { at, verb, title, note, before, when, isGone } = entry;
  return (
    <li className="feed-row" data-gone={isGone || undefined}>
      <span className="feed-at">{at}</span>
      <span className="feed-what">
        {verb} {title && <b>{title}</b>}
        {note && <span className="soft">{note}</span>}
      </span>
      {when && (
        <span className="feed-when">
          {before && (
            <>
              <s>{before}</s>
              <span className="sr-only"> moved to </span>
            </>
          )}
          <span>{when}</span>
        </span>
      )}
    </li>
  );
}

export function Progress({ done, total, label }: { done: number; total: number; label: string }) {
  return (
    <div className="progress">
      <progress value={done} max={total} aria-label={label} />
      <span className="soft">
        {done} of {total}
      </span>
    </div>
  );
}

/** What one connected calendar is and how it is doing. Its buttons come from the page around it. */
export function SourceSummary({ source, email }: { source: SourceView; email: string }) {
  return (
    <>
      <div className="source-head">
        <h2>{source.kind === "microsoft" ? "Outlook, signed in" : "Outlook, by link"}</h2>
        <p className="soft">{source.label}</p>
      </div>
      <p className="source-status" data-health={source.health}>
        <i aria-hidden="true" />
        {source.status}
      </p>
      {source.detail && <p className="source-detail">{source.detail}</p>}
      {source.progress && <Progress {...source.progress} label="Events copied so far" />}
      <dl className="facts">
        <div>
          <dt>Events copied</dt>
          <dd>{source.copied.toLocaleString("en-US")}</dd>
        </div>
        <div>
          <dt>Looks ahead</dt>
          <dd>{source.kind === "microsoft" ? "A year" : "Usually six months"}</dd>
        </div>
        {source.spotsDuplicates && (
          <div>
            <dt>Left out as duplicates</dt>
            <dd>{source.duplicates.toLocaleString("en-US")}</dd>
          </div>
        )}
        <div>
          <dt>Copied to</dt>
          <dd>{email}</dd>
        </div>
      </dl>
    </>
  );
}
