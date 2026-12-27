import { createHash } from "node:crypto";
import type { GraphEvent } from "../../src/engine/graph.ts";
import { plan, type Plan, type PlanInput } from "../../src/engine/plan.ts";
import { endOf, startOf, windowFor } from "../../src/engine/time.ts";
import type { Link, SourceEvent } from "../../src/engine/types.ts";

export const hash = (text: string) => createHash("sha256").update(text).digest("hex");

/** A Tuesday, twelve days before US clocks go back on 1 November 2026. */
export const NOW = Date.parse("2026-10-20T12:00:00Z");
export const WINDOW = windowFor(NOW);

export function graphEvent(over: Partial<GraphEvent> = {}): GraphEvent {
  return {
    id: "AAMk-1",
    type: "singleInstance",
    subject: "Design review",
    body: { content: "Bring the mockups." },
    start: { dateTime: "2026-10-22T15:00:00.0000000", timeZone: "UTC" },
    end: { dateTime: "2026-10-22T16:00:00.0000000", timeZone: "UTC" },
    isAllDay: false,
    isCancelled: false,
    showAs: "busy",
    sensitivity: "normal",
    location: { displayName: "Room 4" },
    onlineMeeting: null,
    isOrganizer: false,
    organizer: { emailAddress: { name: "Priya Shah", address: "Priya@Example.com" } },
    attendees: [{ emailAddress: { name: "Sam Lee", address: "sam@school.example" } }],
    responseStatus: { response: "accepted" },
    isReminderOn: true,
    reminderMinutesBeforeStart: 15,
    webLink: "https://outlook.office365.com/owa/?itemid=AAMk-1",
    ...over,
  };
}

export function sourceEvent(over: Partial<SourceEvent> = {}): SourceEvent {
  return {
    group: "meeting-1",
    occurrence: null,
    title: "Design review",
    when: { allDay: false, start: "2026-10-22T15:00:00.000Z", end: "2026-10-22T16:00:00.000Z" },
    status: "live",
    unanswered: false,
    tentative: false,
    busy: true,
    isPrivate: false,
    reminder: 15,
    location: "Room 4",
    joinUrl: null,
    notes: null,
    organizer: null,
    people: [],
    link: null,
    ...over,
  };
}

export function planFor(events: SourceEvent[], links: Link[] = [], over: Partial<PlanInput> = {}): Plan {
  return plan({
    sourceId: "source-1",
    snapshot: { events, unreadable: [] },
    links,
    window: WINDOW,
    now: NOW,
    hash,
    googleAddress: null,
    fallbackReminder: 10,
    trustMassRemoval: false,
    ...over,
  });
}

/** Applies a plan the way the server would, returning the copies that exist afterwards. */
export function apply(result: Plan, links: Link[] = []): Link[] {
  const after = new Map(links.map((link) => [link.id, link]));
  for (const { id, group, hash: content, event } of result.writes) {
    after.set(id, { id, group, hash: content, start: startOf(event.when), end: endOf(event.when) });
  }
  for (const { link } of result.removals) after.delete(link.id);
  for (const id of result.forget) after.delete(id);
  return [...after.values()];
}

/** Wraps VEVENT blocks the way Exchange publishes them, Windows time zone names included. */
export function outlookFeed(...events: string[]): string {
  return [
    "BEGIN:VCALENDAR",
    "METHOD:PUBLISH",
    "PRODID:Microsoft Exchange Server 2010",
    "VERSION:2.0",
    "X-WR-CALNAME:Calendar",
    "BEGIN:VTIMEZONE",
    "TZID:Eastern Standard Time",
    "BEGIN:STANDARD",
    "DTSTART:16010101T020000",
    "TZOFFSETFROM:-0400",
    "TZOFFSETTO:-0500",
    "RRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=1SU;BYMONTH=11",
    "END:STANDARD",
    "BEGIN:DAYLIGHT",
    "DTSTART:16010101T020000",
    "TZOFFSETFROM:-0500",
    "TZOFFSETTO:-0400",
    "RRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=2SU;BYMONTH=3",
    "END:DAYLIGHT",
    "END:VTIMEZONE",
    ...events.map((event) => event.trim()),
    "END:VCALENDAR",
    "",
  ].join("\r\n");
}

export function vevent(lines: Record<string, string>): string {
  const all = {
    UID: "uid-1",
    SUMMARY: "Seminar",
    CLASS: "PUBLIC",
    PRIORITY: "5",
    DTSTAMP: "20261019T080000Z",
    TRANSP: "OPAQUE",
    STATUS: "CONFIRMED",
    SEQUENCE: "0",
    LOCATION: "",
    "X-MICROSOFT-CDO-APPT-SEQUENCE": "0",
    "X-MICROSOFT-CDO-BUSYSTATUS": "BUSY",
    "X-MICROSOFT-CDO-INTENDEDSTATUS": "BUSY",
    "X-MICROSOFT-CDO-ALLDAYEVENT": "FALSE",
    "X-MICROSOFT-CDO-INSTTYPE": "0",
    "X-MICROSOFT-DISALLOW-COUNTER": "FALSE",
    ...lines,
  };
  return ["BEGIN:VEVENT", ...Object.entries(all).map(([name, value]) => `${name}:${value}`), "END:VEVENT"].join("\r\n");
}
