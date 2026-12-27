"use client";

import { type CSSProperties, useState } from "react";

interface Limit {
  sentence: string;
  why: string;
  /** What the switch answers when it is pressed. */
  answer: string;
  side: "outlook" | "google" | null;
}

const LIMITS: Limit[] = [
  {
    sentence: "Reads your Outlook calendar",
    why: "Titles, times, places and notes, from a week back to a year ahead at most. It can’t change anything there.",
    answer: "Without this there is nothing to carry over.",
    side: "outlook",
  },
  {
    sentence: "Writes to one Google calendar",
    why: "It makes that calendar itself and calls it Outlook. Hide it, recolor it or delete it whenever you like.",
    answer: "Without this there is nowhere to carry it to.",
    side: "google",
  },
  { sentence: "Sees your own Google events", why: "Google only opens the calendars that Carryover made.", answer: "It can’t.", side: null },
  { sentence: "Emails your guests", why: "Guest lists are never copied, so Google has nobody to write to.", answer: "It won’t.", side: null },
  { sentence: "Reads your email", why: "It never asks for that permission, on either side.", answer: "It can’t.", side: null },
];

export function Limits() {
  return (
    <section className="limits" aria-labelledby="limits-title">
      <h2 id="limits-title" data-reveal>
        What it can touch
      </h2>
      <ul>
        {LIMITS.map((limit, index) => (
          <Band key={limit.sentence} limit={limit} index={index} />
        ))}
      </ul>
    </section>
  );
}

function Band({ limit: { sentence, why, answer, side }, index }: { limit: Limit; index: number }) {
  const [isOn, setIsOn] = useState(side !== null);
  const [presses, setPresses] = useState(0);
  const press = () => {
    setPresses((count) => count + 1);
    if (side) setIsOn((on) => !on);
  };
  // The switches that stay off say no by moving a little and coming back.
  const answers = side ? !isOn : presses > 0;
  return (
    <li className="band" data-side={isOn && side ? side : undefined} data-reveal style={{ "--i": index } as CSSProperties}>
      <div>
        <p className="band-sentence">{sentence}</p>
        <p className="band-why">
          {answers && <b>{answer} </b>}
          {why}
        </p>
      </div>
      <span className="ui" data-ui>
        <button key={side ? "on" : presses} type="button" className="switch switch-large" role="switch" aria-checked={isOn} aria-label={sentence} data-refuses={!side && presses > 0 ? "" : undefined} onClick={press} />
      </span>
    </li>
  );
}
