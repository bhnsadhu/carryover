"use client";

import { type CSSProperties, type ReactNode, useState } from "react";
import { Feed, Latest, Permissions, SourceSummary } from "../ui/pieces.tsx";
import { FEED, FIRST_COPY, LATEST, SAMPLE_EMAIL } from "./samples.ts";

interface Stage {
  name: string;
  clause: string;
  text: string;
  /** Said instead where people can also sign in to Microsoft. */
  withSignIn?: string;
  /** Describes the picture beside it. */
  alt: string;
  picture: ReactNode;
}

const STAGES: Stage[] = [
  {
    name: "Sign in",
    clause: "First, sign in with Google",
    text: "Google asks you to allow two things: your email address, and calendars that Carryover makes itself. The ones you already have stay closed to it.",
    alt: "The sign-in panel, listing the two permissions",
    picture: (
      <div className="panel sign-in">
        <b className="panel-title">Sign in with Google</b>
        <Permissions />
        <span className="btn btn-primary">Continue with Google</span>
      </div>
    ),
  },
  {
    name: "Connect",
    clause: "Then point it at Outlook",
    text: "Publish your calendar in Outlook and paste its link. Nobody at your school or company has to approve that.",
    withSignIn: "Sign in to Microsoft, or paste a calendar link if your school or company doesn’t allow apps. Nobody has to approve a link.",
    alt: "The field for an Outlook calendar link, filled in",
    picture: (
      <div className="panel sign-in">
        <b className="panel-title">Paste a calendar link</b>
        <span>Works without anyone’s approval, for school, work and personal accounts.</span>
        <span className="link-form">
          <b>ICS link from Outlook</b>
          <span className="link-field">
            <span className="field">https://outlook.office365.com/owa/calendar/8f2c</span>
            <span className="btn btn-primary">Start copying</span>
          </span>
          <span className="soft">Anyone who has this link can read your calendar, so Carryover stores it encrypted and never shows it again.</span>
        </span>
      </div>
    ),
  },
  {
    name: "First copy",
    clause: "Next, the first copy runs",
    text: "Soonest first, as far ahead as Outlook’s link goes, usually six months. Repeating classes, time zones, places, notes and join links all come along.",
    withSignIn: "Soonest first: a year ahead, or as far as the link goes, usually six months. Repeating classes, time zones, places, notes and join links all come along.",
    alt: "A connected calendar during its first copy, 74 of 119 events done",
    picture: (
      <div className="panel source">
        <SourceSummary source={FIRST_COPY} email={SAMPLE_EMAIL} />
      </div>
    ),
  },
  {
    name: "Done",
    clause: "After that, forget it",
    text: "Moves, new names and cancellations follow by themselves. You hear from it only when Outlook or Google shuts the door.",
    alt: "The list of changes, with an appointment that moved from 1:00 to 2:30 PM",
    picture: (
      <div className="panel">
        <Latest change={LATEST} />
        <Feed days={FEED} />
      </div>
    ),
  },
];

const LAST = STAGES.length - 1;

/** One slider that runs from the Outlook side of the screen to the Google side. */
export function Stages({ hasMicrosoft }: { hasMicrosoft: boolean }) {
  const [current, setCurrent] = useState(0);
  return (
    <section className="stages" id="setup" aria-labelledby="setup-title">
      <h2 id="setup-title" className="sr-only">
        How it works
      </h2>
      <ol className="stages-list">
        {STAGES.map(({ name, clause, text, withSignIn, alt, picture }, index) => (
          <li key={name} data-current={index === current || undefined}>
            <div className="stage-words">
              <h3>{clause}</h3>
              <p>{(hasMicrosoft && withSignIn) || text}</p>
            </div>
            <div className="stage-picture">
              <div className="ui" role="img" aria-label={alt} data-ui>
                {picture}
              </div>
            </div>
          </li>
        ))}
      </ol>
      <div className="stage-slider" style={{ "--at": current / LAST } as CSSProperties}>
        <span className="stage-track" aria-hidden="true">
          <span />
        </span>
        <input type="range" min={0} max={LAST} step={1} value={current} aria-label="Stage" aria-valuetext={STAGES[current]!.name} onChange={(event) => setCurrent(Number(event.target.value))} />
        <div className="stage-names" aria-hidden="true">
          {STAGES.map(({ name }, index) => (
            <button key={name} type="button" tabIndex={-1} data-current={index === current || undefined} onClick={() => setCurrent(index)}>
              {name}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
