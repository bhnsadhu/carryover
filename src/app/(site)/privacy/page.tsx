import type { Metadata } from "next";
import { SITE } from "../../../web/site.ts";

export const metadata: Metadata = {
  title: "Privacy",
  description: "What Carryover reads, what it stores and for how long, and how to make it forget you.",
  alternates: { canonical: "/privacy" },
};

const KEPT: [what: string, why: string, until: string][] = [
  ["Your email address, Google account ID, time zone, and your organization if the account has one", "To know whose calendar this is", "You delete your account"],
  ["The keys to Google and Microsoft, or your calendar link (encrypted)", "To read one calendar and write the other", "You disconnect or delete your account"],
  ["The name of your Outlook calendar, and your settings", "To show them on your dashboard", "You disconnect"],
  ["For each copy: an ID, a fingerprint, the start and the end", "To notice changes and find the copy again", "A week after the event"],
  ["The title and times of recent changes (title encrypted)", "To list them on your dashboard", "30 days have passed"],
  ["Titles of events that couldn’t be copied (encrypted)", "To show you which ones", "They can be copied"],
  ["A fingerprint of your sign-in", "To keep you signed in", "You sign out, or 60 days have passed"],
];

export default function Privacy() {
  return (
    <div className="prose">
      <h1>Privacy</h1>
      <article>
        <p className="lead">
          Carryover reads your Outlook calendar and writes copies to one Google calendar that it makes for you. There are no ads and no analytics. Your data is never sold, shared or used to train AI
          models.
        </p>
        <p>
          Last changed on December 27, 2026. <a href={`${SITE.repo}/commits/main/src/app/(site)/privacy/page.tsx`}>Every earlier version</a> is public.
        </p>

        <h2>What it reads</h2>
        <ul>
          <li>From Google: your email address, your account ID, whether the account belongs to an organization, and the calendars that Carryover made. Google keeps your other calendars closed to it.</li>
          <li>
            From Outlook: events from a week back to a year ahead at most, with their title, time, place, notes, organizer, join link and reminder, and whether you accepted. A calendar link also holds
            older events, which it skips. With the Microsoft sign-in it looks for your Google address on the guest list, so it can leave out an invite you already have. It never stores guest lists.
          </li>
          <li>From your browser: your time zone.</li>
        </ul>

        <h2>What it stores</h2>
        <table>
          <thead>
            <tr>
              <th scope="col">What</th>
              <th scope="col">What for</th>
              <th scope="col">Until</th>
            </tr>
          </thead>
          <tbody>
            {KEPT.map(([what, why, until]) => (
              <tr key={what}>
                <th scope="row">{what}</th>
                <td data-label="What for">
                  <span>{why}</span>
                </td>
                <td data-label="Until">
                  <span>{until}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>The events themselves only pass through. Their notes, places, join links and guests are never written to the database.</p>
        <p>
          Encryption is there in case someone ever gets hold of the database. It doesn’t hide anything from the server itself, which needs those keys to do its work. Nobody reads your calendar, unless you
          ask for help and agree to it, or the law requires it.
        </p>

        <h2>Where it is</h2>
        <p>
          Vercel runs the site and Neon holds the database, both in the eastern United States. Every connection is encrypted. Like any web host, Vercel sees your IP address, and it keeps Carryover’s
          technical logs for an hour. Neon can turn the database back by up to six hours, so what you erase is completely gone after that.
        </p>

        <h2>Cookies</h2>
        <p>
          There are two, and it can’t work without them. One keeps you signed in for up to 60 days. The other lasts ten minutes while you connect an account, to make sure the answer from Google or Microsoft
          is yours. Neither follows you anywhere.
        </p>

        <h2>How to leave</h2>
        <p>
          Press Disconnect or Delete account on <a href="/app">your dashboard</a>. Deleting erases your account, keys and list of changes on the spot, and gives up the access to Google. You choose whether
          the copies stay on your Google calendar.
        </p>
        <p>
          You can also shut Carryover out without asking it: at <a href="https://myaccount.google.com/connections">Google</a>, at Microsoft for{" "}
          <a href="https://myapps.microsoft.com">school and work accounts</a> or <a href="https://account.live.com/consent/Manage">personal ones</a>, or by unpublishing the calendar in Outlook.
        </p>

        <h2>Google’s rules</h2>
        <p>
          Carryover’s use and transfer to any other app of information received from Google APIs will adhere to the{" "}
          <a href="https://developers.google.com/terms/api-services-user-data-policy">Google API Services User Data Policy</a>, including the Limited Use requirements.
        </p>

        <h2>Changes and questions</h2>
        <p>
          If this page changes, so does the date at the top. Carryover is a personal project, run by the owner of <a href={SITE.repo}>the repository</a>. You can{" "}
          <a href={`${SITE.repo}/issues`}>ask a question there</a>, but it will be public, so leave out anything private.
        </p>
      </article>
    </div>
  );
}
