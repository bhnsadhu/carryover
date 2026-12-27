"use client";

import { useState } from "react";
import { GoogleLink } from "../ui/time-zone.tsx";

const PLACES = {
  school: "Schools often don’t allow app sign-ins. Then you publish the calendar in Outlook and paste its link, which needs nobody’s approval.",
  work: "Try the Microsoft sign-in first. If your company wants to approve apps, a published calendar link does the same job.",
  home: "One sign-in with Microsoft and nobody has to approve anything.",
} as const;

const BY_LINK = "You publish the calendar in Outlook and paste its link. That needs nobody’s approval.";

/** The last line of the page has a gap in it, and the gap is the form. */
export function Blank({ hasMicrosoft }: { hasMicrosoft: boolean }) {
  const [place, setPlace] = useState<keyof typeof PLACES>("school");
  return (
    <section className="blank" aria-labelledby="blank-title">
      <h2 id="blank-title" data-reveal>
        <span>
          My Outlook is from{" "}
          <select aria-label="Where your Outlook account is from" value={place} onChange={(event) => setPlace(event.target.value as keyof typeof PLACES)}>
            {Object.keys(PLACES).map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        </span>{" "}
        <GoogleLink className="blank-go">Connect it</GoogleLink>
      </h2>
      <p aria-live="polite" data-reveal>
        {hasMicrosoft ? PLACES[place] : BY_LINK}
      </p>
    </section>
  );
}
