import { meetingLink, showMeetingLinks } from "./links.ts";
import type { GoogleEventBody, SourceEvent } from "./types.ts";

/** Google cuts descriptions at 8,192 characters. This leaves room for the lines around the notes. */
const MAX_NOTES = 6_500;
const MAX_LINE = 1_000;
const MAX_REMINDER = 40_320;

const PLACEHOLDER_LOCATION = /^(microsoft )?teams meeting$|^online( meeting)?$/i;

/**
 * How every invite that Google Calendar emails ends: the guest list, buttons to answer with, and small
 * print. An answer given there would count for the Outlook account, and the guests' addresses stay private.
 */
const GOOGLE_ENDING = /^Guests[ \t]*\n(?:(?!Guests[ \t]*\n).*\n)*?Forwarding this invitation could allow .*$/m;

export interface MappingOptions {
  /** Marks the copy as Carryover's, so it can find its own events again. */
  tag: string;
  /** Used when Outlook doesn't say. Null for no reminder. */
  fallbackReminder: number | null;
}

export function toGoogleEvent(event: SourceEvent, { tag, fallbackReminder }: MappingOptions): GoogleEventBody {
  const notes = event.notes ? tidy(event.notes) : null;
  const place = event.location && !PLACEHOLDER_LOCATION.test(event.location) ? showMeetingLinks(event.location) : null;
  const joinUrl = event.joinUrl ?? meetingLink(place) ?? meetingLink(notes);

  const facts = [
    event.unanswered ? "You haven’t answered this invite in Outlook yet." : null,
    // Without a room, the link is what the location says already.
    joinUrl && place && !place.includes(joinUrl) ? `Join: ${joinUrl}` : null,
    event.organizer ? `From ${[event.organizer.name, event.organizer.email && `(${event.organizer.email})`].filter(Boolean).join(" ")}` : null,
  ].filter(Boolean);
  const footer = `Copied from Outlook by Carryover. Change it in Outlook, because edits here get overwritten.${event.link ? `\n${event.link}` : ""}`;

  return {
    summary: event.title.slice(0, MAX_LINE),
    description: [facts.join("\n"), shorten(notes), footer].filter(Boolean).join("\n\n"),
    location: (place ?? joinUrl ?? "").slice(0, MAX_LINE),
    ...times(event),
    status: event.tentative ? "tentative" : "confirmed",
    transparency: event.busy ? "opaque" : "transparent",
    visibility: event.isPrivate ? "private" : "default",
    reminders: { useDefault: false, overrides: reminders(event, fallbackReminder) },
    ...(event.link ? { source: { title: "Outlook", url: event.link } } : {}),
    // Guests are left out on purpose: adding them would make Google email everyone an invite.
    extendedProperties: { private: { carryover: tag } },
  };
}

function times({ when }: SourceEvent): Pick<GoogleEventBody, "start" | "end"> {
  // The unused field is cleared, or a timed event could never turn into an all-day one.
  if (when.allDay) return { start: { date: when.start, dateTime: null }, end: { date: when.end, dateTime: null } };
  return { start: { dateTime: when.start, date: null }, end: { dateTime: when.end, date: null } };
}

function reminders(event: SourceEvent, fallback: number | null): { method: "popup"; minutes: number }[] {
  if (event.reminder === "none") return [];
  const minutes = event.reminder === "unspecified" ? (event.when.allDay ? null : fallback) : event.reminder;
  return minutes === null ? [] : [{ method: "popup", minutes: Math.min(Math.max(minutes, 0), MAX_REMINDER) }];
}

/**
 * Google reads descriptions as HTML, so Outlook's `<https://...>` links would vanish as unknown tags.
 *
 * Anybody can send an invite, so no step here may take long over a text that was made to be slow.
 */
function tidy(notes: string): string {
  const text = showMeetingLinks(notes.replace(/\r\n?/g, "\n").replace(GOOGLE_ENDING, ""))
    .replace(WORD_AND_LINK, unfold)
    .replace(/<([^<>\s@]+@[^<>\s]+)>/g, "($1)")
    .replace(/<(?=[a-z/!])/gi, "&lt;")
    .replace(/_{10,}/g, "---");
  const lines = text.split("\n").map((line) => line.trimEnd());
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** `Slides<https://example.com>`, or a word without a link. Taking those as well means that no word is read twice. */
const WORD_AND_LINK = /([^\s<>()[\]"']*)<(https?|mailto|tel):([^<>\s]+)>|[^\s<>()[\]"']+/gi;

/** Outlook puts the address of a link behind its words. Where the words show it already, once is enough. */
function unfold(word: string, words: string, scheme: string | undefined, rest: string): string {
  if (!scheme) return word;
  const kind = scheme.toLowerCase();
  if (kind === "tel") return /\d/.test(words) ? words : `${words} ${rest}`.trim();
  if (kind === "mailto") return words.toLowerCase() === rest.toLowerCase() ? words : words ? `${words} (${rest})` : rest;
  const address = `${kind}:${rest}`;
  const isShown = words.includes(".") && bare(address).startsWith(bare(words));
  return words && !isShown ? `${words} ${address} ` : `${address} `;
}

const bare = (address: string) => address.replace(/^https?:\/\//i, "").toLowerCase();

const shorten = (notes: string | null) => (notes && notes.length > MAX_NOTES ? `${notes.slice(0, MAX_NOTES).trimEnd()}…` : notes);

/** What a person would notice on the calendar. Used to spot copies someone edited by hand. */
export interface VisibleEvent {
  summary?: string;
  location?: string;
  start?: { dateTime?: string | null; date?: string | null };
  end?: { dateTime?: string | null; date?: string | null };
}

export function looksTheSame(body: GoogleEventBody, onGoogle: VisibleEvent): boolean {
  const moment = (time: VisibleEvent["start"]) => time?.date ?? (time?.dateTime ? Date.parse(time.dateTime) : null);
  // If Google tidies up spaces or line breaks, that isn't an edit. Taken for one, it would be put back every day.
  const words = (text = "") => text.replace(/\s+/g, " ").trim();
  return (
    words(body.summary) === words(onGoogle.summary) &&
    words(body.location) === words(onGoogle.location) &&
    moment(body.start) === moment(onGoogle.start) &&
    moment(body.end) === moment(onGoogle.end)
  );
}
