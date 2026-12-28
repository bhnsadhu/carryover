import type { Metadata } from "next";
import type { CSSProperties, ReactNode } from "react";
import { Blank } from "../../site/blank.tsx";
import { Limits } from "../../site/limits.tsx";
import { LiveSentence } from "../../site/live-sentence.tsx";
import { Stages } from "../../site/stages.tsx";
import { hasMicrosoft } from "../../web/context.ts";
import { SITE } from "../../web/site.ts";

export const metadata: Metadata = { alternates: { canonical: "/" } };

const order = (index: number) => ({ "--i": index }) as CSSProperties;

export default function Home() {
  return (
    <>
      <LiveSentence />
      <Stages hasMicrosoft={hasMicrosoft()} />
      <Comparison />
      <Limits />
      <Failures />
      <Questions />
      <Blank hasMicrosoft={hasMicrosoft()} />
    </>
  );
}

function Comparison() {
  const both = hasMicrosoft();
  const rows: { what: string; google: ReactNode; link: string; signedIn: string }[] = [
    {
      what: "Changes show up",
      google: (
        <>
          Every 24 to 48 hours, <a href="https://support.microsoft.com/en-us/outlook/calendar-sharing-in-microsoft-365">says Microsoft</a>
        </>
      ),
      link: "About every 15 minutes",
      signedIn: "When Microsoft reports them",
    },
    ...(both ? [{ what: "How far ahead", google: "Usually six months", link: "Usually six months", signedIn: "A year" }] : []),
    { what: "You need", google: "A published calendar link", link: "The same link", signedIn: "One sign-in" },
    { what: "An invite that also went to your Gmail", google: "Shows twice", link: "Shows twice", signedIn: "Shows once" },
    { what: "Your school or company can stop it by", google: "Turning off publishing", link: "Turning off publishing", signedIn: "Not allowing apps" },
  ];
  return (
    <section className="compare" aria-labelledby="compare-title">
      <div className="compare-head">
        <h2 id="compare-title" data-reveal>
          Why not just subscribe?
        </h2>
        <p data-reveal>Google Calendar can follow a published Outlook calendar without any help. It works, but it takes its time.</p>
      </div>
      <table data-columns={both ? 3 : 2}>
        <thead>
          <tr data-reveal>
            <td />
            <th scope="col">Google’s own subscription</th>
            <th scope="col">Carryover{both && ", with a link"}</th>
            {both && <th scope="col">Carryover, signed in to Microsoft</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ what, google, link, signedIn }, index) => (
            <tr key={what} data-reveal style={order(index)}>
              <th scope="row">{what}</th>
              <td data-label="Google alone">
                <span>{google}</span>
              </td>
              <td data-label={both ? "Carryover, link" : "Carryover"}>
                <span>{link}</span>
              </td>
              {both && (
                <td data-label="Carryover, sign-in">
                  <span>{signedIn}</span>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

const FAILURES: [what: string, does: string, you: string][] = [
  ["Outlook or Google goes down", "Keeps what it managed and tries again, waiting a little longer each time", "Nothing"],
  ["Outlook sends half a calendar", "Throws that answer away, because a half-read calendar must never delete anything", "Nothing"],
  ["Most of your calendar vanishes at once", "Keeps the copies and looks a second time before believing it", "Nothing"],
  ["The clocks change", "Keeps a weekly 9:00 at 9:00", "Nothing"],
  ["You delete a copy by mistake", "Puts it back within a day", "Nothing"],
  ["Carryover itself stops halfway", "Starts over and lands on the same copies instead of making a second set", "Nothing"],
  ["Outlook stops sharing your titles", "Keeps the copies as they were, and says so on your Google calendar", "Publish all details again"],
  ["Outlook ends the connection", "Puts a warning on your Google calendar, with a pop-up", "Reconnect once"],
];

function Failures() {
  return (
    <section className="failures" aria-labelledby="failures-title">
      <h2 id="failures-title" data-reveal>
        <span>When things </span>
        <span>go wrong</span>
      </h2>
      <table>
        <thead>
          <tr data-reveal>
            <th scope="col">What happens</th>
            <th scope="col">What Carryover does</th>
            <th scope="col">What you do</th>
          </tr>
        </thead>
        <tbody>
          {FAILURES.map(([what, does, you], index) => (
            <tr key={what} data-reveal style={order(index)}>
              <th scope="row">{what}</th>
              <td>{does}</td>
              <td data-you={you}>{you}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p data-reveal>
        Each of these is <a href={`${SITE.repo}/tree/main/test`}>a test in the repository</a>.
      </p>
    </section>
  );
}

/** An answer in two versions is for a site with the Microsoft sign-in, and for one without. */
const QUESTIONS: [question: string, answer: string | { signIn: string; linkOnly: string }][] = [
  ["What does it cost?", "Nothing. It runs on free hosting, so there is a limit on how many people fit. If it’s full, you can run your own copy from the code."],
  [
    "Will I see an event twice?",
    {
      signIn:
        "If somebody also invited your Gmail address, Google already has that event and Carryover leaves it out. This works with the Microsoft sign-in. A calendar link doesn’t say who was invited, so there you would see both. Copies you once made by hand show up twice as well. Delete yours, because these stay up to date.",
      linkOnly:
        "Only if it is on your own Google calendar already, because somebody also invited your Gmail address or you copied it by hand. Carryover can’t look there. If you made that copy, delete it, because this one stays up to date.",
    },
  ],
  [
    "How far ahead does it copy?",
    {
      signIn: "A year with the Microsoft sign-in. A calendar link usually goes six months ahead, and whatever is further away gets copied by itself once it is near enough.",
      linkOnly: "As far as Outlook’s link goes, which is usually six months. Whatever is further away gets copied by itself once it is near enough.",
    },
  ],
  [
    "What if I change a copy in Google?",
    "The color you give it stays. The time, title and place belong to Outlook, so Carryover puts those back within a day. To really change an event, change it in Outlook.",
  ],
  [
    "Do reminders come along?",
    {
      signIn: "With the Microsoft sign-in, each event keeps its own. A calendar link leaves reminders out, so there you choose one that goes for every event.",
      linkOnly: "Not Outlook’s own, because a calendar link leaves them out. You choose one reminder here, and it goes for every event.",
    },
  ],
  ["Does it work the other way around?", "Not yet. What you add in Google stays in Google. Outlook to Google came first, because that is the way invites get missed."],
  [
    "How do I stop it?",
    "Press Disconnect or Delete account. You choose whether the copies stay on Google or go. Deleting the account erases everything Carryover stored about you.",
  ],
];

function Questions() {
  const version = hasMicrosoft() ? "signIn" : "linkOnly";
  return (
    <section className="questions" id="questions" aria-labelledby="questions-title">
      <h2 id="questions-title" data-reveal>
        Before you connect it
      </h2>
      <div>
        {QUESTIONS.map(([question, answer], index) => (
          <details key={question} data-reveal style={order(index)}>
            <summary>{question}</summary>
            <p>{typeof answer === "string" ? answer : answer[version]}</p>
          </details>
        ))}
      </div>
    </section>
  );
}
