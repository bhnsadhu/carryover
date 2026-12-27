import type { Metadata } from "next";
import { SITE } from "../../../web/site.ts";

export const metadata: Metadata = {
  title: "Terms",
  description: "What you can expect from Carryover, and what it expects from you.",
  alternates: { canonical: "/terms" },
};

export default function Terms() {
  return (
    <div className="prose">
      <h1>Terms</h1>
      <article>
        <p className="lead">Carryover is a free personal project. It is careful with your calendar, but it comes without guarantees. By connecting a calendar you agree to what follows.</p>
        <p>
          Last changed on December 27, 2026. <a href={`${SITE.repo}/commits/main/src/app/(site)/terms/page.tsx`}>Every earlier version</a> is public.
        </p>

        <h2>What it does</h2>
        <p>
          It copies events from the Outlook calendars you connect to a Google calendar that it makes for you, and keeps those copies up to date. A copy can be late or missing when Outlook, Google or
          Carryover has trouble. For something you can’t afford to miss, look in Outlook too.
        </p>

        <h2>What it costs</h2>
        <p>Nothing. It runs on free hosting, so places are limited, and it can stop for a while when a monthly allowance runs out.</p>

        <h2>What it expects from you</h2>
        <ul>
          <li>Only connect calendars that are yours to use. If your school or employer doesn’t want its calendar copied elsewhere, their rules come first.</li>
          <li>Don’t use it to break into, overload or spy on anything or anyone.</li>
          <li>Be old enough to have your own Google and Microsoft accounts where you live.</li>
        </ul>

        <h2>How it ends</h2>
        <p>
          You can disconnect or delete your account at any moment. Carryover can change or stop, and it can close accounts that break these terms or put the service at risk. Copies that are already on your
          Google calendar stay there, because that calendar is yours.
        </p>

        <h2>No guarantees</h2>
        <p>
          Carryover is provided “as is”, without warranties of any kind. As far as the law allows, whoever runs it isn’t liable for missed appointments, lost data or any other damage that comes from using
          it. Nothing here takes away rights that the law doesn’t let you give up.
        </p>

        <h2>The code and the names</h2>
        <p>
          The code is open source under the <a href={`${SITE.repo}/blob/main/LICENSE`}>MIT license</a>, so you can also run it yourself. Google Calendar and Outlook are trademarks of Google and Microsoft.
          Neither company makes, runs or endorses Carryover.
        </p>

        <h2>Changes and questions</h2>
        <p>
          If these terms change, so does the date at the top. Questions are welcome as <a href={`${SITE.repo}/issues`}>issues in the repository</a>.
        </p>
      </article>
    </div>
  );
}
