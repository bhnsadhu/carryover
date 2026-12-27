import type { SyncWindow, When } from "./types.ts";

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

const DAYS_BACK = 7;
const DAYS_AHEAD = 366;

/** A week back, a year ahead. Aligned to UTC days so it only moves once a day. */
export function windowFor(now: number): SyncWindow {
  const today = Math.floor(now / DAY) * DAY;
  return { start: today - DAYS_BACK * DAY, end: today + DAYS_AHEAD * DAY };
}

export function startOf(when: When): number {
  return Date.parse(when.allDay ? `${when.start}T00:00:00Z` : when.start);
}

export function endOf(when: When): number {
  return Date.parse(when.allDay ? `${when.end}T00:00:00Z` : when.end);
}

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
}

/** Google rejects ranges that end before they start, and Outlook allows zero-length reminders. */
export function timed(start: number, end: number): When {
  return {
    allDay: false,
    start: new Date(start).toISOString(),
    end: new Date(Math.max(end, start + MINUTE)).toISOString(),
  };
}

export function allDay(start: string, end: string): When {
  return { allDay: true, start, end: end > start ? end : addDays(start, 1) };
}

export function overlaps(when: When, window: SyncWindow): boolean {
  return startOf(when) < window.end && endOf(when) > window.start;
}

export function isTimeZone(name: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: name });
    return true;
  } catch {
    return false;
  }
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function offsetAt(instant: number, zone: string): number {
  let formatter = formatters.get(zone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatters.set(zone, formatter);
  }
  const part: Record<string, number> = {};
  for (const { type, value } of formatter.formatToParts(instant)) part[type] = Number(value);
  const asUtc = Date.UTC(part.year!, part.month! - 1, part.day!, part.hour!, part.minute!, part.second!);
  return asUtc - Math.floor(instant / 1000) * 1000;
}

/**
 * Turns a wall-clock reading (written as if it were UTC) into the real instant in `zone`.
 *
 * Around a daylight saving change a reading can happen twice or not at all. Repeated
 * times resolve to the first pass, and skipped times move forward past the gap, which is
 * what RFC 5545 asks for.
 */
export function wallClockToInstant(wallClock: number, zone: string): number {
  const before = wallClock - offsetAt(wallClock - DAY, zone);
  const after = wallClock - offsetAt(wallClock + DAY, zone);
  const isReal = (instant: number) => instant + offsetAt(instant, zone) === wallClock;
  return !isReal(before) && isReal(after) ? after : before;
}
