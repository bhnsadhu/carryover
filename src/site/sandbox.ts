import { plan } from "../engine/plan.ts";
import { HOUR, MINUTE, timed, windowFor } from "../engine/time.ts";
import type { GoogleEventBody, Hash, Link, SourceEvent } from "../engine/types.ts";

/**
 * The homepage's own little sync. `plan` is the same function the server runs, so what the
 * page shows happening to the copy is what would really happen to it.
 */

/** A Tuesday. Times are read as UTC all the way through, so every visitor sees the same clock. */
const TUESDAY = Date.UTC(2027, 0, 5);

export interface Invite {
  title: string;
  /** Minutes after midnight. */
  start: number;
  isCalledOff: boolean;
}

export const FIRST_INVITE: Invite = { title: "Study group", start: 15 * 60, isCalledOff: false };

export interface Carried {
  invite: Invite;
  /** What Google would hold now, or null once the copy is gone. */
  copy: GoogleEventBody | null;
  /** What the sync just did, in words. */
  said: string;
  links: Link[];
}

export function carry(invite: Invite, links: Link[] = []): Carried {
  const now = TUESDAY - 8 * HOUR;
  const result = plan({
    sourceId: "homepage",
    snapshot: { events: [toSourceEvent(invite)], unreadable: [] },
    links,
    window: windowFor(now),
    now,
    hash: quickHash,
    googleAddress: null,
    fallbackReminder: null,
    trustMassRemoval: false,
  });

  const [write] = result.writes;
  if (write) {
    const { id, group, hash, body, previous } = write;
    const at = moment(invite);
    return { invite, copy: body, said: wordsFor(previous, at), links: [{ id, group, hash, start: at, end: at + HOUR }] };
  }
  if (result.removals.length) return { invite, copy: null, said: "Called off in Outlook, so the copy is gone from Google too.", links: [] };
  if (!links.length) return { invite, copy: null, said: "Still called off, so there is nothing to copy.", links };
  return { invite, copy: result.unchanged[0]!.body, said: "Nothing to do. The copy already matches.", links };
}

function wordsFor(previous: Link | null, at: number): string {
  if (!previous) return "Copied to Google.";
  if (previous.start !== at) return `Moved the copy from ${clock(minutes(previous.start))} to ${clock(minutes(at))}.`;
  return "Renamed the copy. Same event, new title.";
}

const moment = ({ start }: Invite) => TUESDAY + start * MINUTE;
const minutes = (at: number) => (at - TUESDAY) / MINUTE;

function toSourceEvent(invite: Invite): SourceEvent {
  const at = moment(invite);
  return {
    group: "study-group",
    occurrence: null,
    title: invite.title.trim() || "Untitled",
    when: timed(at, at + HOUR),
    status: invite.isCalledOff ? "cancelled" : "live",
    unanswered: false,
    tentative: false,
    busy: true,
    isPrivate: false,
    reminder: 15,
    location: "Library, floor 2",
    joinUrl: null,
    notes: null,
    organizer: null,
    people: [],
    link: null,
  };
}

/** "3:00 PM" for 900. */
export function clock(minutesAfterMidnight: number): string {
  const hour = Math.floor(minutesAfterMidnight / 60);
  const minute = String(minutesAfterMidnight % 60).padStart(2, "0");
  return `${hour % 12 || 12}:${minute} ${hour < 12 ? "AM" : "PM"}`;
}

/** Fast and not secure, which is fine for one made-up event. The server uses SHA-256. */
export const quickHash: Hash = (text) => {
  let digest = "";
  for (let seed = 1; seed <= 5; seed++) {
    let mix = Math.imul(seed, 0x9e3779b1);
    for (let index = 0; index < text.length; index++) mix = Math.imul(mix ^ text.charCodeAt(index), 0x01000193) + (mix >>> 13);
    digest += (mix >>> 0).toString(16).padStart(8, "0");
  }
  return digest;
};
