"use client";

import { type CSSProperties, useEffect, useId, useRef, useState } from "react";
import { EventBlock } from "../ui/pieces.tsx";
import { GoogleLink } from "../ui/time-zone.tsx";
import { SITE } from "../web/site.ts";
import { type Carried, FIRST_INVITE, type Invite, carry, clock } from "./sandbox.ts";

/** The names Google Calendar gives its event colours. */
const COLOURS = [
  ["Tangerine", "#f4511e"],
  ["Banana", "#f6bf26"],
  ["Sage", "#33b679"],
  ["Peacock", "#039be5"],
  ["Flamingo", "#e67c73"],
] as const;

const EASE_EXPO = "cubic-bezier(0.16, 1, 0.3, 1)";
const EASE_EXIT = "cubic-bezier(0.55, 0.055, 0.675, 0.19)";

interface Scene extends Carried {
  /** The copy to draw. Outlives a removal, so there is something to see leaving. */
  shown: { title: string; start: number };
}

function advance(invite: Invite, last?: Scene): Scene {
  const next = carry(invite, last?.links);
  return { ...next, shown: next.copy ? { title: next.copy.summary, start: invite.start } : (last?.shown ?? { title: invite.title, start: invite.start }) };
}

const slotTime = (start: number) => `Tuesday, ${clock(start)}`;

/** The headline is the demo: change the invite on the first line and its copy is carried over to the second. */
export function LiveSentence() {
  const [invite, setInvite] = useState(FIRST_INVITE);
  const [scene, setScene] = useState(() => advance(FIRST_INVITE));
  const wasTouched = useRef(false);
  const isBehind = invite !== scene.invite;

  // Waits until the visitor stops typing or dragging, so one change is one sync.
  useEffect(() => {
    if (!isBehind) return;
    const timer = setTimeout(() => setScene((last) => advance(invite, last)), 420);
    return () => clearTimeout(timer);
  }, [invite, isBehind]);

  // One move by itself, to show what happens here. Never after the visitor has started, and never twice.
  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const timer = setTimeout(() => {
      if (!wasTouched.current && window.scrollY < window.innerHeight / 2) setInvite((now) => ({ ...now, start: 16 * 60 + 30 }));
    }, 2_800);
    return () => clearTimeout(timer);
  }, []);

  const change = (patch: Partial<Invite>) => {
    wasTouched.current = true;
    setInvite((now) => ({ ...now, ...patch }));
  };

  return (
    <div className="hero">
      <Sentence invite={invite} scene={scene} />
      <div className="hero-below">
        <div className="hero-pitch">
          <p className="lead">Carryover copies the events in your Outlook calendar into Google Calendar, then keeps every copy up to date on its own.</p>
          <GoogleLink className="button">Connect calendars</GoogleLink>
          <p className="hero-terms">Free. Works with school, work and personal Outlook.</p>
        </div>
        <Remote invite={invite} scene={scene} change={change} />
      </div>
    </div>
  );
}

function Sentence({ invite, scene }: { invite: Invite; scene: Scene }) {
  const { shown, copy, said } = scene;
  const flyer = useRef<HTMLSpanElement>(null);
  const landed = useRef<HTMLSpanElement>(null);
  const lastScene = useRef(scene);

  // The copy lifts off the invite, leaves the line on the right and comes back in on the left of the next one.
  useEffect(() => {
    if (lastScene.current === scene) return;
    lastScene.current = scene;
    if (!scene.copy || !flyer.current || !landed.current) return;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
      landed.current.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200 });
      return;
    }
    const from = flyer.current.getBoundingClientRect();
    const to = landed.current.getBoundingClientRect();
    flyer.current.animate(
      [
        { opacity: 1, transform: "none" },
        { opacity: 1, transform: `translateX(${window.innerWidth - from.left}px)` },
      ],
      { duration: 380, easing: EASE_EXIT },
    );
    landed.current.animate([{ transform: `translateX(${-to.right}px)` }, { transform: "none" }], { duration: 620, delay: 300, easing: EASE_EXPO, fill: "backwards" });
  }, [scene]);

  return (
    <h1 className="sentence">
      <span className="sentence-line">
        <span className="mask">
          <span style={{ "--i": 0 } as CSSProperties}>Sent to Outlook</span>
        </span>{" "}
        <span className="slot" aria-hidden="true" data-ui>
          <EventBlock tone="outlook" title={invite.title.trim() || "Untitled"} when={slotTime(invite.start)} isOver={invite.isCalledOff} />
          <span className="flyer" ref={flyer}>
            <EventBlock tone="google" title={shown.title} when={slotTime(shown.start)} />
          </span>
        </span>
      </span>{" "}
      <span className="sentence-line">
        <span className="slot" aria-hidden="true" data-gone={copy ? undefined : ""} title={said} data-ui>
          <span className="landed" ref={landed}>
            <EventBlock tone="google" title={shown.title} when={slotTime(shown.start)} />
          </span>
        </span>
        <span className="mask">
          <span style={{ "--i": 1 } as CSSProperties}>lands in Google</span>
        </span>
      </span>
    </h1>
  );
}

function Remote({ invite, scene, change }: { invite: Invite; scene: Scene; change: (patch: Partial<Invite>) => void }) {
  const id = useId();
  const [colour, setColour] = useState<string>(COLOURS[0][1]);
  const pick = (hex: string) => {
    setColour(hex);
    // Colour means Google everywhere on this page, so the whole page follows.
    document.documentElement.style.setProperty("--copy", hex);
  };

  return (
    <form className="remote" data-ui onSubmit={(event) => event.preventDefault()}>
      <fieldset>
        <legend>Change the invite and watch its copy</legend>
        <div className="remote-grid">
          <div className="chip">
            <label htmlFor={`${id}-title`}>Title</label>
            <input id={`${id}-title`} type="text" value={invite.title} maxLength={22} autoComplete="off" onChange={(event) => change({ title: event.target.value })} />
          </div>
          <div className="chip">
            <label htmlFor={`${id}-start`}>
              Starts <output htmlFor={`${id}-start`}>{clock(invite.start)}</output>
            </label>
            <input id={`${id}-start`} type="range" min={480} max={1260} step={30} value={invite.start} aria-valuetext={clock(invite.start)} onChange={(event) => change({ start: Number(event.target.value) })} />
          </div>
          <div className="chip chip-row">
            <label htmlFor={`${id}-off`}>Call it off</label>
            <button id={`${id}-off`} type="button" className="switch" role="switch" aria-checked={invite.isCalledOff} onClick={() => change({ isCalledOff: !invite.isCalledOff })} />
          </div>
          <div className="chip chip-row" role="radiogroup" aria-label="Colour on Google">
            <span aria-hidden="true">Colour</span>
            <span className="swatches">
              {COLOURS.map(([name, hex]) => (
                <label key={hex} style={{ "--swatch": hex } as CSSProperties}>
                  <input type="radio" name={`${id}-colour`} checked={colour === hex} onChange={() => pick(hex)} />
                  <span className="sr-only">{name}</span>
                </label>
              ))}
            </span>
          </div>
        </div>
        <p className="remote-said" role="status">
          {scene.said}
        </p>
        <details className="remote-code">
          <summary>See what Google receives</summary>
          <pre>
            <code>{scene.copy ? JSON.stringify(scene.copy, null, 2) : "DELETE"}</code>
          </pre>
          <p className="soft">
            Worked out in your browser by{" "}
            <a href={`${SITE.repo}/blob/main/src/engine/plan.ts`}>the same code that runs the real sync</a>.
          </p>
        </details>
      </fieldset>
    </form>
  );
}
