import { hasTitles, readIcs } from "../src/engine/ics.ts";
import { DAY, startOf, windowFor } from "../src/engine/time.ts";
import { cleanLink, fetchLink } from "../src/server/link.ts";

/**
 * Reads a published Outlook calendar the way the sync does and says what it found, without an account
 * and without writing anything: npm run read-link -- "https://outlook.office365.com/owa/calendar/…/calendar.ics"
 */
const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const day = (at: number) => new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

try {
  const text = await fetchLink(cleanLink(process.argv[2] ?? ""));
  const { events, unreadable } = readIcs(text, { start: 0, end: Date.now() + 1_100 * DAY }, zone);
  const starts = events.map(({ when }) => startOf(when)).sort((a, b) => a - b);
  const upcoming = readIcs(text, windowFor(Date.now()), zone).events.filter(({ status }) => status === "live");
  console.log(`Entries in the file:  ${text.match(/^BEGIN:VEVENT/gim)?.length ?? 0} (${Math.ceil(text.length / 1024)} KB)`);
  console.log(`Dates they come to:   ${starts.length}${starts.length ? `, ${day(starts[0]!)} to ${day(starts.at(-1)!)}` : ""}`);
  console.log(`To be copied now:     ${upcoming.length}`);
  if (events.length > 2 && !hasTitles(events)) console.log("They only say when you’re busy. Publish the calendar again with “Can view all details”.");
  for (const { title, reason } of unreadable) console.log(`Left out: ${title ?? "an event without a title"}. ${reason}.`);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
