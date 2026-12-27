import type { Metadata } from "next";
import { headers } from "next/headers";
import { Feed, Latest, Permissions, SourceSummary, Wordmark } from "../../ui/pieces.tsx";
import { GoogleLink } from "../../ui/time-zone.tsx";
import type { DashboardView } from "../../ui/types.ts";
import { getContext, hasMicrosoft, isReady } from "../../web/context.ts";
import { isInAppBrowser } from "../../web/in-app.ts";
import { NOTICES, isNotice } from "../../web/notices.ts";
import { currentUser } from "../../web/session.ts";
import { SITE } from "../../web/site.ts";
import { dashboardView } from "../../web/view.ts";
import { signOutAction } from "./actions.ts";
import { CheckNow, CopyAddress, DeleteAccount, LinkForm, LiveRefresh, SourceButtons, SourceSettings } from "./parts.tsx";

export const metadata: Metadata = { title: "Your calendars", robots: { index: false, follow: false } };

/** Covers the actions on this page too, since a first copy can take a few minutes. */
export const maxDuration = 300;

type Notice = { title: string; detail: string } | null;

export default async function Dashboard({ searchParams }: { searchParams: Promise<{ notice?: string | string[] }> }) {
  const { notice: code } = await searchParams;
  const notice: Notice = isNotice(code) ? NOTICES[code] : null;
  const user = await currentUser();
  if (!user) return <SignedOut notice={notice} isInApp={isInAppBrowser((await headers()).get("user-agent"))} />;

  const view = await dashboardView(await getContext(), user);
  return (
    <div className="app ui">
      <header className="app-bar">
        <a href="/" aria-label="Carryover, home page">
          <Wordmark />
        </a>
        <div className="app-bar-end">
          <span className="soft">{view.email}</span>
          <form action={signOutAction}>
            <button className="btn btn-quiet">Sign out</button>
          </form>
        </div>
      </header>
      <main className="app-main">
        <div className="app-title">
          <div>
            <h1>{view.title}</h1>
            <p className="soft" aria-live="polite">
              {view.subtitle}
            </p>
          </div>
          {view.needsGoogle ? (
            <GoogleLink className="btn btn-primary" again>
              Sign in with Google
            </GoogleLink>
          ) : (
            view.canCheck && <CheckNow isBusy={view.isBusy} />
          )}
        </div>
        {notice && <NoticePanel notice={notice} />}
        {view.sources.length > 0 ? <Calendars view={view} /> : <Connect />}
      </main>
      <LiveRefresh isBusy={view.isBusy} />
    </div>
  );
}

function NoticePanel({ notice }: { notice: NonNullable<Notice> }) {
  return (
    <section className="notice" role="status">
      <h2>{notice.title}</h2>
      <p>{notice.detail}</p>
    </section>
  );
}

function Calendars({ view }: { view: DashboardView }) {
  return (
    <div className="app-columns">
      <div className="app-stack">
        {view.latest && <Latest change={view.latest} />}
        <section className="panel" aria-labelledby="feed-title">
          <h2 id="feed-title">What changed</h2>
          {view.feed.length ? <Feed days={view.feed} /> : <p className="empty">Nothing yet. Every event that gets added, moved or removed will be listed here.</p>}
        </section>
      </div>
      <div className="app-stack">
        {view.sources.map((source) => (
          <section className="panel source" key={source.id}>
            <SourceSummary source={source} email={view.email} />
            {source.problems.length > 0 && (
              <details className="more">
                <summary>{source.problems.length === 1 ? "1 event couldn’t be copied" : `${source.problems.length} events couldn’t be copied`}</summary>
                <ul>
                  {source.problems.map(({ title, reason }, index) => (
                    <li key={index}>
                      <b>{title}</b> <span className="soft">{reason}</span>
                    </li>
                  ))}
                </ul>
              </details>
            )}
            {source.health !== "outlook" && source.health !== "calendar" && <SourceSettings source={source} email={view.email} />}
            <SourceButtons source={source} />
          </section>
        ))}
        <details className="panel more add">
          <summary>Add another Outlook calendar</summary>
          <Connect />
        </details>
        <section className="panel account" aria-labelledby="account-title">
          <h2 id="account-title">Your account</h2>
          <p className="soft">Deleting it erases everything Carryover stored about you.</p>
          <DeleteAccount />
        </section>
      </div>
    </div>
  );
}

function Connect() {
  return (
    <div className="connect">
      {hasMicrosoft() && (
        <section className="panel" aria-labelledby="connect-microsoft">
          <h2 id="connect-microsoft">Sign in to Outlook</h2>
          <p>Best for personal accounts, and for schools and workplaces that allow apps. Changes arrive as soon as Microsoft reports them, reminders included.</p>
          <p>Carryover can only read your calendar. It can’t see mail or change anything.</p>
          <a className="btn btn-primary" href="/api/microsoft/start">
            Sign in to Outlook
          </a>
          <p className="soft">If Microsoft asks for an administrator’s approval, come back and use a link instead.</p>
        </section>
      )}
      <section className="panel" aria-labelledby="connect-link">
        <h2 id="connect-link">{hasMicrosoft() ? "Paste a calendar link" : "Paste your Outlook calendar link"}</h2>
        <p>Works without anyone’s approval, for school, work and personal accounts. Checked about every 15 minutes.</p>
        <p>A link usually holds the next six months. Whatever is further away gets copied by itself once it is near enough.</p>
        <ol className="steps">
          <li>
            Open Outlook in a browser (
            <a href="https://outlook.office.com/calendar" target="_blank" rel="noreferrer">
              school or work
            </a>
            ,{" "}
            <a href="https://outlook.live.com/calendar" target="_blank" rel="noreferrer">
              personal
            </a>
            ) and go to Settings, Calendar, Shared calendars.
          </li>
          <li>Under Publish a calendar, pick your calendar and “Can view all details”, then press Publish.</li>
          <li>Copy the ICS link, not the HTML one, and paste it here.</li>
        </ol>
        <p className="soft">If Publish a calendar isn’t there, your school or company has turned it off, and only its IT department can change that.</p>
        <LinkForm />
      </section>
    </div>
  );
}

function SignedOut({ notice, isInApp }: { notice: Notice; isInApp: boolean }) {
  const address = `${SITE.url}/app`;
  const shown = !isReady() ? NOTICES.not_ready : isInApp ? NOTICES.in_app : notice;
  return (
    <div className="app ui">
      <header className="app-bar">
        <a href="/" aria-label="Carryover, home page">
          <Wordmark />
        </a>
      </header>
      <main className="app-main app-narrow">
        {shown && <NoticePanel notice={shown} />}
        <section className="panel sign-in">
          <h1>Sign in with Google</h1>
          <p>Use the Google account whose calendar should get your Outlook events. Google will ask you to allow two things:</p>
          <Permissions />
          {isReady() && !isInApp && <GoogleLink className="btn btn-primary">Continue with Google</GoogleLink>}
          {isReady() && isInApp && (
            <div className="copy-address">
              <span>{address.replace(/^https?:\/\//, "")}</span>
              <CopyAddress address={address} />
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
