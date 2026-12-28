# Carryover

**Outlook invites, copied into Google Calendar and kept up to date without you.**

**[Try it → carryover.bhanusadhu.com](https://carryover.bhanusadhu.com)** Free. The homepage demo runs the real sync engine, no account needed.

![The Carryover homepage at work. An invite called "Study group" moves from 3:00 to 4:30 PM on the Outlook line, and its orange copy slides over to the Google line. The invite is renamed "Lab report due", moved to 9:30 AM, turned blue, called off so that the copy disappears, and switched back on. Then the exact event Google receives opens, followed by the four setup steps, from signing in to a list of changes that arrived by themselves.](docs/screenshots/demo.gif)

## The problem

Plenty of students and employees live in Google Calendar, while the invites go to a school or work Outlook account. They learn that a meeting moved when they happen to open the other calendar.

Google can subscribe to a published Outlook calendar, but a change [can take 24 to 48 hours](https://support.microsoft.com/en-us/outlook/calendar-sharing-in-microsoft-365) to arrive. That is no use for a class that moved this morning. Copying invites by hand means noticing every change yourself.

**The goal: an Outlook invite is on Google within about 15 minutes, and after setup nobody has to think about it again.**

## How it works

1. **Sign in with Google.** Carryover gets your email address and the calendars it makes itself. Google keeps the ones you already have closed to it.
2. **Point it at Outlook.** Publish your calendar in Outlook and paste the link, which needs nobody's approval. Where the Microsoft sign-in is switched on, that works too, and brings changes in sooner.
3. **Let the first copy run.** Soonest first, as far ahead as Outlook's link goes, with repeating classes, time zones, places, notes and join links.
4. **Forget about it.** Moves, new names and cancellations follow by themselves. If Outlook or Google ends the connection, you hear about it.

![The dashboard with sample data. "Google is up to date", 118 events copied. A coffee moved from 4:00 to 5:00 PM is shown side by side in Outlook and on Google, above a list of what changed: one event moved, two removed with the reason, one added, and 119 copied the first time.](docs/screenshots/dashboard.png)

## Product decisions

| Decision | Trade-off |
| --- | --- |
| **Two ways into Outlook:** a published calendar link, or a Microsoft sign-in | By default, Microsoft makes [an administrator approve](https://mc.merill.net/message/MC1163922) any app that reads a school or work calendar. A link needs nobody. But it has to be checked every 15 minutes or so, it usually ends after six months, and it leaves out reminders and guest lists. |
| **A calendar of its own on Google** | The narrowest Google permission that allows writing only covers calendars an app made, so your own events stay out of reach. The cost is one more calendar in your list. |
| **Outlook to Google only** | Two directions would need write access to a school account, and rules for who wins. Invites only get missed in one direction. A copy you edit on Google is put back within a day, except for its color. |
| **Guest lists are never copied** | Google would email every guest an invitation. So the copy doesn't tell you who else is coming, and the list at the end of Google's own invites is cut from the notes too. |
| **Bad news goes on the calendar** | Nobody opens the dashboard of something that works by itself. A lost connection becomes a calendar event with a pop-up, at the price of one event that isn't yours. |
| **Free hosting with 25 places** | The whole thing costs nothing to run. In return it stops taking accounts before a busy month could pause it for everybody. Anyone left out can [run their own copy](docs/SELF_HOSTING.md). |

## Architecture

```mermaid
flowchart TD
  subgraph starts["Starts a sync"]
    direction LR
    ms["Microsoft<br/>reports a change"] ~~~ clock["Schedule<br/>every 15 minutes"] ~~~ hand["Dashboard<br/>Check now"]
  end
  subgraph sync["Carryover"]
    direction LR
    read["Read<br/>Graph or published link"] --> plan["Plan<br/>Outlook against every copy"] --> write["Write<br/>four at a time, with retries"]
  end
  subgraph kept["What is kept"]
    direction LR
    google["Google Calendar<br/>the copies"] ~~~ db["Postgres<br/>their IDs, sealed keys"]
  end
  starts --> sync --> kept
```

Pages, dashboard and sync all run on Vercel, with Postgres at Neon. The schedule calls one private function, which looks after every calendar that is due. The plan step in [src/engine](src/engine) touches no network and no database, so the homepage can run the same code in your browser.

## Hard problems

### A failed sync must never leave a second copy

Google can save an event and lose the reply on the way back. Trying again would make another one. So the ID of each copy is worked out from the Outlook event itself, and a repeat lands on the copy that is already there. Carryover also compares whole calendars instead of following a stream of changes, so the next run puts right whatever the last one missed ([plan.ts](src/engine/plan.ts)).

In 12 random test runs with **442** failures, Google turned away **134** second copies. **0** were left at the end. The runs use fixed seeds, and `npm test` prints the count of each one ([chaos.test.ts](test/server/chaos.test.ts)).

### Half a calendar looks like a mass deletion

An empty or cut-off answer says that everything is gone, and a trusting sync would clean out Google. Carryover refuses a file without its last line. If at least half of the upcoming events vanish at once, and at least three, it keeps the copies and looks again 10 minutes later or more.

An empty calendar therefore removes **0** copies at first sight. Real cancellations still go through right away ([sync-suite.ts](test/support/sync-suite.ts)).

### Real calendar links don't follow the book

The first version read published calendars the way the standard describes them. Some real ones name a time zone and [never define it](https://gist.github.com/florisvanvugt/b6ef1c67f98c20944ec3c9ebd7da76d4), and that version would have left out every event in them. Errors come as a detour to one page with the real status hidden in its address, so less than two hours of trouble at Microsoft would have passed for a deleted calendar.

Now Carryover knows the **142** names that Windows has [for time zones](src/engine/windows-zones.ts). If a mistake spoils a whole file, it goes [event by event](src/engine/ics.ts) and leaves out only the bad ones. A dead link still gets a look every six hours, so syncing [carries on by itself](test/server/outages.test.ts) if it comes back.

As a check, it read four calendars that universities publish from Outlook, and a student's own. All **243** dates match separate calculations that share no code with it. `npm run read-link` tries it on any published calendar, without an account.

### The free schedule doesn't promise a time

On Vercel's free plan, each run may [start at any moment](https://vercel.com/docs/schedules/concepts) in its 15-minute window. The first rule skipped any link checked less than 14 minutes before, which sounds safe. In a simulation of two million runs with random start times, it threw away **34%** of them. A 5-minute rule brought the average time between checks from **22.8 minutes** to **15.9**. The live schedule has been kinder so far. Its last **50** runs started 15 minutes apart, to the second.

The dashboard only promises times that such a schedule can keep ([sync.ts](src/server/sync.ts), [view.ts](src/web/view.ts)).

### Every calendar, every 15 minutes, on four free CPU hours a month

Reading a 500-event calendar takes 10 ms of CPU, and almost every check finds nothing new. So Carryover first takes a fingerprint of the file, without the time stamps that Outlook renews on every request, and stops if it knows it already ([link.ts](src/server/link.ts)). An uneventful check went from **10 ms** to **1.4 ms**.

Anybody can send an invite, so its notes must not be able to eat up those four hours. The first clean-up read long runs of spaces again and again, and 100 KB of them took **13 seconds**. Now a megabyte of the worst input we could think of takes less than **50 ms**, and a test keeps it that way ([google.ts](src/engine/google.ts)).

## Results

- **156 tests** pass in about 6 seconds, and run on GitHub after [every push](https://github.com/bhnsadhu/carryover/actions). The server tests talk over HTTP to a [pretend Google and Outlook](stand-ins/server.ts) that refuse, lose replies and end access on command, with a real Postgres in memory.
- **One suite of 18** runs twice, once for each way into Outlook: moves, cancellations, two syncs at once, an expired key, a Google calendar that somebody deleted.
- **12 random runs** mix 40 edits, failures and lost records each, and only pass if Google ends up equal to Outlook, event by event.
- **100 / 100 / 100** in Lighthouse for accessibility, best practices and SEO on the live homepage, on phone and desktop. The signed-in dashboard also gets **100** for accessibility.
- **209 KB** is the whole homepage, engine included. Its largest text is there after **1.1 s** on a desktop and **1.7 s** on a simulated phone with 1.6 Mbps and a quarter of the CPU. Nothing shifts while it loads (CLS **0**).

### On a real account

The first one was a student's school calendar, connected with a published link. What it had ahead was a weekly meeting with **53** dates, and all of them were on Google after about 20 seconds. Then one event was added, moved and deleted, with a clock running:

- **Within 10 seconds** each change was in Outlook's published link.
- **1 second** after the next check began, the new event was on Google. The move, with a new title, took about as long after pressing Check now, and changed the copy that was there.
- **Gone** from Google with the next check, once it was deleted in Outlook.

So nearly all of the wait is the time until the next check, 15 minutes at most.

The calendar also showed what no test had. The school's mail filter puts its own address in front of the links in an invite. Of the 20 online meetings in the file, past ones included, **4** got a wrong join link that way, one of them with the word "Meeting" stuck to its password. Now [links.ts](src/engine/links.ts) finds the address behind the filter, and all 20 are right.

**Not measured yet:** the Microsoft sign-in has only met a pretend Microsoft, written from the official documentation, so the first real one may bring surprises too. Nobody knows yet how many connections still work after months without a hand on them.

## How it was built

1. **Engine first.** Readers for both kinds of Outlook calendar, the planner and the mapping to Google, as plain functions with tests, before there was a server.
2. **A server against stand-ins.** Accounts, sign-ins, retries and scheduled checks, built against a Google and an Outlook that could be told to fail. The random runs were part of it from the start.
3. **Dashboard and trial.** Connecting, settings, a list of what changed, and one command that runs the whole product without an account anywhere.
4. **A homepage that works.** The headline became the demo: change the invite on its first line, and the engine carries the copy over to the second.
5. **Going live.** Real hosting asked for changes that no test had: a schedule that may start at any moment in its window, and a robots file that hid the site's own share image. People who arrive inside another app, where Google refuses sign-ins, now get a link to copy.
6. **The first real calendar.** The copy was complete at the first try, but its invites taught the mapping three things: to look behind mail filters, to leave out the guest list that Google writes into the notes, and to show each link once.

## Tech stack

| Layer | Technology |
| --- | --- |
| Frontend | Next.js 16 (App Router), React 19, TypeScript, plain CSS |
| Backend | Route handlers on Vercel Functions, Vercel Schedules |
| Data | Postgres on Neon, with keys, links and titles sealed by AES-256-GCM |
| Calendars | Google Calendar API, Microsoft Graph, ical.js for published links |
| Sign-in | OAuth 2.0 and OpenID Connect with PKCE, no library |
| Testing | Node's test runner, PGlite, stand-in Google and Microsoft servers |
| Cost | $0 a month: Vercel Hobby and Neon Free |

## Run it locally

This needs Node 24 and nothing else.

```bash
npm install
npm run try         # the whole product on localhost:3000, with a pretend Google and Outlook
npm test            # 156 tests, no account or database needed
npm run typecheck   # silent when all is well
npm run build       # production build, updates the database first if there is one
```

`npm run try` also opens a control panel on localhost:4000, where you send invites, move them, or cut off access. For real accounts, copy [.env.example](.env.example) to `.env.local` and follow [docs/SELF_HOSTING.md](docs/SELF_HOSTING.md). Every push to `main` deploys the live site.

## Project structure

```
src/
  engine/       reads events, plans the changes, maps them to Google
  server/       accounts, both ways into Outlook, the sync, the scheduled check
  web/          sessions, sign-in handshakes, what the dashboard shows
  app/          pages and routes
  site/         the homepage's parts, with the live demo
  ui/           what the homepage and the dashboard share
stand-ins/      the pretend Google and Outlook
test/           engine, server and web tests
db/migrations/  the database, in plain SQL
```

## What's next

Known limits:

- **A link ends after about six months.** That is what [Microsoft's support says](https://learn.microsoft.com/en-gb/answers/questions/1531591/how-to-view-published-shared-calendar-more-than-6), and an administrator can change it. Later events get copied once they are near enough. The Microsoft sign-in reads a year.
- **A link can't tell who was invited.** If somebody also invited your Gmail address, you see that event twice. The Microsoft sign-in spots it. Events you once copied by hand show twice either way, because your own calendars are closed to Carryover.
- **Google to Outlook doesn't exist.** What you add on Google stays there.

Then, in this order: a month of daily use, counting the connections that still work without anyone touching them; the Microsoft sign-in with a real account; and only then the other direction.
