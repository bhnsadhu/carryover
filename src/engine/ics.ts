import ICAL from "ical.js";
import { DAY, addDays, allDay, isTimeZone, overlaps, timed, wallClockToInstant } from "./time.ts";
import { CALLED_OFF, type Snapshot, type SourceEvent, type SyncWindow, type Unreadable, type When } from "./types.ts";
import { WINDOWS_ZONES } from "./windows-zones.ts";

/** What Outlook writes in place of a title when a calendar is published for free and busy times only. */
const BUSY_WORD = /^(busy|free|tentative|away|working elsewhere)$/i;

export const hasTitles = (events: SourceEvent[]): boolean => events.some(({ title }) => !BUSY_WORD.test(title));

/** Enough for a daily event that started 65 years ago. Stops a hostile rule from looping. */
const MAX_REPEATS = 24_000;

class CannotRead extends Error {}

/**
 * Reads a published Outlook calendar. Throws if the file as a whole is not a complete
 * calendar, because a half-downloaded one looks exactly like mass deletion.
 */
export function readIcs(text: string, window: SyncWindow, floatingZone: string): Snapshot {
  const trimmed = text.replace(/^\uFEFF/, "").trim();
  if (!/^BEGIN:VCALENDAR/i.test(trimmed)) throw new Error("That link did not return a calendar");
  if (!/END:VCALENDAR$/i.test(trimmed)) throw new Error("The calendar arrived incomplete");

  const snapshot: Snapshot = { events: [], unreadable: [] };
  for (const calendar of parse(tidy(trimmed), snapshot.unreadable)) {
    const byMeeting = new Map<string, ICAL.Component[]>();
    for (const component of calendar.getAllSubcomponents("vevent")) {
      const uid = textOf(component, "uid") ?? `${textOf(component, "summary")}@${component.getFirstPropertyValue("dtstart")}`;
      byMeeting.set(uid, [...(byMeeting.get(uid) ?? []), component]);
    }
    for (const [uid, components] of byMeeting) readMeeting(uid, components, window, floatingZone, snapshot);
  }
  return snapshot;
}

/** Joins folded lines again and drops whatever is no property at all, such as a stray line break in somebody's notes. */
function tidy(text: string): string {
  const lines = text.replace(/\r?\n[ \t]/g, "").split(/\r?\n/);
  return lines.filter((line) => /^[\w-]+[;:]/.test(line)).map(quoteZone).join("\r\n");
}

/** A zone called "(UTC+00:00) London" or "tzone://Microsoft/Utc" has a colon in it, which ends the name early unless there are quotes. */
function quoteZone(line: string): string {
  const value = line.lastIndexOf(":");
  const needsQuotes = /^(DTSTART|DTEND|RECURRENCE-ID|EXDATE|RDATE);/i.test(line) && line.indexOf(":") < value && !line.includes('"');
  return needsQuotes ? line.slice(0, value).replace(/TZID=([^;]*)/i, 'TZID="$1"') + line.slice(value) : line;
}

const REASON = "Outlook wrote this event in a form Carryover could not read";

/** One event with a mistake in it can make the whole file unreadable. Then each event is tried by itself, and only the bad ones are left out. */
function parse(text: string, unreadable: Unreadable[]): ICAL.Component[] {
  try {
    return calendarsIn(text);
  } catch (error) {
    const sound = text.replace(/^BEGIN:VEVENT\r\n[\s\S]*?^END:VEVENT\r\n/gim, (event) => {
      try {
        calendarsIn(`BEGIN:VCALENDAR\r\n${event}END:VCALENDAR`);
        return event;
      } catch {
        const valueOf = (name: string) => event.match(new RegExp(`^${name}(?:;[^:]*)?:(.+)$`, "im"))?.[1]?.replace(/\\([\\,;])/g, "$1").trim();
        const group = valueOf("UID");
        // Without its id, nobody could tell which copies on Google have to stay.
        if (!group) throw error;
        unreadable.push({ group, title: valueOf("SUMMARY") ?? null, reason: REASON });
        return "";
      }
    });
    return calendarsIn(sound);
  }
}

function calendarsIn(text: string): ICAL.Component[] {
  const parsed = ICAL.parse(text) as unknown[];
  const roots = (typeof parsed[0] === "string" ? [parsed] : parsed) as ConstructorParameters<typeof ICAL.Component>[0][];
  return roots.map((jcal) => new ICAL.Component(jcal));
}

function readMeeting(uid: string, components: ICAL.Component[], window: SyncWindow, zone: string, into: Snapshot): void {
  // A cancelled meeting that was sent again can leave two entries under one id.
  const masters = components
    .filter((component) => !component.hasProperty("recurrence-id"))
    .sort((a, b) => String(a.getFirstPropertyValue("dtstart")).localeCompare(String(b.getFirstPropertyValue("dtstart"))));
  masters.slice(1).forEach((extra, index) => readMeeting(`${uid}#${index + 2}`, [extra], window, zone, into));

  const found: SourceEvent[] = [];
  try {
    const master = masters[0];
    const changed = new Map<string, ICAL.Component>();
    for (const component of components) {
      if (component.hasProperty("recurrence-id")) changed.set(slotOf(component, "recurrence-id", zone), component);
    }

    if (master && (master.hasProperty("rrule") || master.hasProperty("rdate"))) {
      const first = timeOf(master, "dtstart");
      const length = lengthOf(master);
      const dates = new ICAL.RecurExpansion({ component: master, dtstart: first });
      let repeats = 0;
      for (let date = dates.next(); date; date = dates.next()) {
        if (++repeats > MAX_REPEATS) throw new CannotRead("It repeats too many times to read");
        const slot = instantOf(date, master, "dtstart", zone);
        if (slot >= window.end) break;
        if (slot + length.toSeconds() * 1000 + DAY < window.start) continue;
        const key = new Date(slot).toISOString();
        if (changed.has(key)) continue;
        const finish = date.clone();
        finish.addDuration(length);
        found.push(readComponent(uid, key, master, whenOf(date, finish, master, zone)));
      }
    } else if (master) {
      found.push(readComponent(uid, null, master, whenFrom(master, zone)));
    }

    // Moved or edited dates, plus single dates someone was invited to without the whole series.
    for (const [key, component] of changed) {
      found.push(readComponent(uid, key, component, whenFrom(component, zone)));
    }
  } catch (error) {
    const reason = error instanceof CannotRead ? error.message : REASON;
    into.unreadable.push({ group: uid, title: components[0] ? textOf(components[0], "summary") : null, reason } satisfies Unreadable);
    return;
  }
  into.events.push(...found.filter((event) => overlaps(event.when, window)));
}

function readComponent(uid: string, occurrence: string | null, component: ICAL.Component, when: When): SourceEvent {
  const title = textOf(component, "summary");
  const status = textOf(component, "status")?.toUpperCase();
  const showAs = textOf(component, "x-microsoft-cdo-busystatus")?.toUpperCase();
  const privacy = textOf(component, "class")?.toUpperCase();
  // Outlook keeps a cancelled meeting on the calendar, retitled and marked free, until you delete it.
  const cancelled = status === "CANCELLED" || (CALLED_OFF.test(title ?? "") && (showAs === "FREE" || showAs === undefined));

  return {
    group: uid,
    occurrence,
    title: (cancelled ? title?.replace(CALLED_OFF, "") : title) || "(No title)",
    when,
    status: cancelled ? "cancelled" : "live",
    unanswered: false,
    tentative: status === "TENTATIVE" || showAs === "TENTATIVE",
    busy: showAs ? showAs !== "FREE" && showAs !== "WORKINGELSEWHERE" : textOf(component, "transp")?.toUpperCase() !== "TRANSPARENT",
    isPrivate: privacy === "PRIVATE" || privacy === "CONFIDENTIAL",
    reminder: reminderOf(component),
    location: textOf(component, "location"),
    joinUrl: null,
    notes: textOf(component, "description"),
    organizer: null,
    people: peopleOf(component),
    link: null,
  };
}

function textOf(component: ICAL.Component, name: string): string | null {
  const value = component.getFirstPropertyValue(name);
  return value === null || value === undefined ? null : String(value).trim() || null;
}

function peopleOf(component: ICAL.Component): string[] {
  const properties = [...component.getAllProperties("organizer"), ...component.getAllProperties("attendee")];
  const addresses = properties.map((property) => String(property.getFirstValue()).replace(/^mailto:/i, "").trim().toLowerCase());
  return [...new Set(addresses.filter((address) => address.includes("@")))];
}

function reminderOf(component: ICAL.Component): SourceEvent["reminder"] {
  for (const alarm of component.getAllSubcomponents("valarm")) {
    const trigger = alarm.getFirstPropertyValue("trigger");
    if (trigger instanceof ICAL.Duration) return Math.max(0, Math.round(-trigger.toSeconds() / 60));
  }
  return "unspecified";
}

function timeOf(component: ICAL.Component, name: string): ICAL.Time {
  const value = component.getFirstPropertyValue(name);
  if (!(value instanceof ICAL.Time)) throw new CannotRead("It has no usable date");
  return value;
}

function lengthOf(component: ICAL.Component): ICAL.Duration {
  const start = timeOf(component, "dtstart");
  if (component.hasProperty("dtend")) return timeOf(component, "dtend").subtractDate(start);
  const duration = component.getFirstPropertyValue("duration");
  if (duration instanceof ICAL.Duration) return duration;
  return ICAL.Duration.fromSeconds(start.isDate ? 86_400 : 0);
}

function whenFrom(component: ICAL.Component, zone: string): When {
  const start = timeOf(component, "dtstart");
  if (component.hasProperty("dtend")) return whenOf(start, timeOf(component, "dtend"), component, zone);
  const end = start.clone();
  end.addDuration(lengthOf(component));
  return whenOf(start, end, component, zone);
}

function whenOf(start: ICAL.Time, end: ICAL.Time, component: ICAL.Component, zone: string): When {
  if (start.isDate) return allDay(dateOf(start), end.isDate ? dateOf(end) : addDays(dateOf(start), 1));
  // Outlook sometimes writes an all-day event as midnight to midnight with a flag beside it.
  const flagged = textOf(component, "x-microsoft-cdo-alldayevent")?.toUpperCase() === "TRUE";
  if (flagged && isMidnight(start) && isMidnight(end)) return allDay(dateOf(start), dateOf(end));
  return timed(instantOf(start, component, "dtstart", zone), instantOf(end, component, component.hasProperty("dtend") ? "dtend" : "dtstart", zone));
}

function slotOf(component: ICAL.Component, name: string, zone: string): string {
  return new Date(instantOf(timeOf(component, name), component, name, zone)).toISOString();
}

function instantOf(time: ICAL.Time, component: ICAL.Component, property: string, floatingZone: string): number {
  const wallClock = Date.UTC(time.year, time.month - 1, time.day, time.hour, time.minute, time.second);
  if (time.isDate) return wallClock;
  if (time.zone && time.zone !== ICAL.Timezone.localTimezone) return time.toUnixTime() * 1000;

  // ical.js quietly treats a zone the file doesn't define as local time, which would move the meeting.
  const written = component.getFirstProperty(property)?.getFirstParameter("tzid");
  if (!written) return wallClockToInstant(wallClock, floatingZone);
  const zone = /^tzone:\/\/Microsoft\/Utc$/i.test(written) ? "UTC" : (WINDOWS_ZONES[written] ?? written);
  if (!isTimeZone(zone)) throw new CannotRead(`It uses a time zone Carryover doesn’t know (${written})`);
  return wallClockToInstant(wallClock, zone);
}

function dateOf(time: ICAL.Time): string {
  return `${String(time.year).padStart(4, "0")}-${String(time.month).padStart(2, "0")}-${String(time.day).padStart(2, "0")}`;
}

function isMidnight(time: ICAL.Time): boolean {
  return time.hour === 0 && time.minute === 0 && time.second === 0;
}
