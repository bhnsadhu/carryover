/** When something happens. Timed values are UTC instants; all-day values are plain dates. */
export type When =
  | { allDay: false; start: string; end: string }
  /** `end` is exclusive, the way both Google and iCalendar write it. */
  | { allDay: true; start: string; end: string };

/**
 * One calendar entry with provider quirks already removed. Microsoft Graph and
 * published calendar links both produce this, so nothing downstream knows which
 * route an event took.
 */
export interface SourceEvent {
  /** The meeting or series this entry belongs to. */
  group: string;
  /** Which date of a repeating series this is, by its original slot. Null for one-offs. */
  occurrence: string | null;
  title: string;
  when: When;
  status: "live" | "cancelled" | "declined";
  /** True when the invite has not been answered in Outlook. */
  unanswered: boolean;
  tentative: boolean;
  busy: boolean;
  isPrivate: boolean;
  /** Minutes before the start, "none" if Outlook has it off, "unspecified" if the route can't say. */
  reminder: number | "none" | "unspecified";
  location: string | null;
  joinUrl: string | null;
  notes: string | null;
  organizer: { name: string | null; email: string | null } | null;
  /** Everyone on the invite, lowercased. Only used to spot duplicates, never copied. */
  people: string[];
  /** Opens the original in Outlook. */
  link: string | null;
}

/** Outlook puts this in front of the title of a meeting that was called off. */
export const CALLED_OFF = /^cancell?ed:\s*/i;

/** An entry that exists in Outlook but could not be read safely. */
export interface Unreadable {
  group: string;
  title: string | null;
  reason: string;
}

/** Everything in the sync window at one moment. Only ever built from a complete read. */
export interface Snapshot {
  events: SourceEvent[];
  unreadable: Unreadable[];
}

export interface SyncWindow {
  start: number;
  end: number;
}

/** A copy that already exists on the Google side. */
export interface Link {
  id: string;
  group: string;
  hash: string;
  start: number;
  end: number;
}

/** The part of a Google Calendar event that Carryover writes. */
export interface GoogleEventBody {
  summary: string;
  description: string;
  location: string;
  start: { dateTime: string; date?: null } | { date: string; dateTime?: null };
  end: { dateTime: string; date?: null } | { date: string; dateTime?: null };
  status: "confirmed" | "tentative";
  transparency: "opaque" | "transparent";
  visibility: "default" | "private";
  reminders: { useDefault: false; overrides: { method: "popup"; minutes: number }[] };
  source?: { title: string; url: string };
  extendedProperties: { private: Record<string, string> };
}

/** Text in, hex digest out. Injected so the engine runs unchanged in Node and in a browser. */
export type Hash = (text: string) => string;
