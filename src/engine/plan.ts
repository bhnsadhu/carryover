import { toGoogleEvent } from "./google.ts";
import { DAY } from "./time.ts";
import type { GoogleEventBody, Hash, Link, Snapshot, SourceEvent, SyncWindow } from "./types.ts";

/** Raise this when the mapping to Google changes, so existing copies get rewritten once. */
export const MAPPING_VERSION = 2;

/** From here up, events vanishing together is treated as a possible glitch rather than a clear-out. */
const SUSPICIOUS_COUNT = 3;
const SUSPICIOUS_SHARE = 0.5;

export type RemovalReason = "cancelled" | "declined" | "duplicate" | "gone";

export interface Write {
  id: string;
  group: string;
  hash: string;
  body: GoogleEventBody;
  event: SourceEvent;
  /** The copy as it stands, or null when this is new. */
  previous: Link | null;
}

export interface Removal {
  link: Link;
  reason: RemovalReason;
  /** The Outlook entry, when it still exists. */
  event: SourceEvent | null;
}

export interface Plan {
  writes: Write[];
  removals: Removal[];
  /** Finished events that left the window. Their copies stay on Google as history. */
  forget: string[];
  /** Live events left out because the invite also went to the Google address. */
  duplicates: SourceEvent[];
  /** Copies that already match Outlook. */
  unchanged: Write[];
  /** Copies that would be removed if this snapshot is to be believed. Zero when nothing is held. */
  held: number;
}

export interface PlanInput {
  sourceId: string;
  snapshot: Snapshot;
  links: Link[];
  window: SyncWindow;
  now: number;
  hash: Hash;
  /** The Google address to check guest lists for, or null to copy everything. */
  googleAddress: string | null;
  fallbackReminder: number | null;
  /** True once the same mass disappearance has been seen on two separate checks. */
  trustMassRemoval: boolean;
}

/**
 * Compares everything in Outlook with every copy on Google and returns the difference.
 *
 * It works from whole snapshots rather than a stream of changes, so it has no history to
 * get wrong: whatever was missed, repeated or half finished last time is put right here.
 */
export function plan(input: PlanInput): Plan {
  const { sourceId, snapshot, links, window, now, hash } = input;
  const existing = new Map(links.map((link) => [link.id, link]));
  const wanted = new Map<string, Write>();
  const unwanted = new Map<string, { reason: RemovalReason; event: SourceEvent }>();

  for (const event of snapshot.events) {
    const id = googleId(sourceId, event, hash);
    const reason = event.status !== "live" ? event.status : invitedAt(event, input.googleAddress) ? "duplicate" : null;
    if (reason) {
      unwanted.set(id, { reason, event });
      continue;
    }
    const body = toGoogleEvent(event, { tag: sourceId, fallbackReminder: input.fallbackReminder });
    wanted.set(id, {
      id,
      group: groupId(event.group, hash),
      hash: hash(JSON.stringify([MAPPING_VERSION, body])).slice(0, 24),
      body,
      event,
      previous: existing.get(id) ?? null,
    });
  }

  const writes: Write[] = [];
  const unchanged: Write[] = [];
  for (const write of wanted.values()) (write.previous?.hash === write.hash ? unchanged : writes).push(write);

  const unreadable = new Set(snapshot.unreadable.map(({ group }) => groupId(group, hash)));
  const removals: Removal[] = [];
  const gone: Removal[] = [];
  const forget: string[] = [];

  for (const link of links) {
    if (wanted.has(link.id)) continue;
    const known = unwanted.get(link.id);
    // The first day of the window is fuzzy: providers disagree about where an all-day event starts.
    if (link.end <= window.start + DAY) forget.push(link.id);
    else if (known) removals.push({ link, ...known });
    else if (!unreadable.has(link.group)) gone.push({ link, reason: "gone", event: null });
  }

  const upcoming = links.filter((link) => link.end > now).length;
  const goneUpcoming = gone.filter(({ link }) => link.end > now).length;
  const suspicious = goneUpcoming >= SUSPICIOUS_COUNT && goneUpcoming >= upcoming * SUSPICIOUS_SHARE;
  const hold = suspicious && !input.trustMassRemoval;

  return {
    writes,
    removals: hold ? removals : [...removals, ...gone],
    forget,
    duplicates: [...unwanted.values()].filter(({ reason }) => reason === "duplicate").map(({ event }) => event),
    unchanged,
    held: hold ? gone.length : 0,
  };
}

/**
 * The same Outlook event always gets the same Google id. A retry after a crash therefore
 * lands on the copy that is already there instead of making a second one.
 */
export function googleId(sourceId: string, event: Pick<SourceEvent, "group" | "occurrence">, hash: Hash): string {
  return `co${hash(JSON.stringify([sourceId, event.group, event.occurrence])).slice(0, 40)}`;
}

function groupId(group: string, hash: Hash): string {
  return hash(group).slice(0, 16);
}

function invitedAt(event: SourceEvent, address: string | null): boolean {
  if (!address) return false;
  const target = canonicalAddress(address);
  return event.people.some((person) => canonicalAddress(person) === target);
}

/** Gmail ignores dots and anything after a plus sign, so john.doe+work@ and johndoe@ are one inbox. */
export function canonicalAddress(address: string): string {
  const [local = "", domain = ""] = address.trim().toLowerCase().split("@");
  const mailbox = local.split("+")[0]!;
  const isGmail = domain === "gmail.com" || domain === "googlemail.com";
  return isGmail ? `${mailbox.replaceAll(".", "")}@gmail.com` : `${mailbox}@${domain}`;
}

/**
 * Decides whether an invite to the Google address really reaches Google Calendar.
 *
 * Plenty of people have a Google account under their school or work address while the mail
 * goes to Outlook. Treating those invites as duplicates would hide every meeting, and a
 * missing meeting is far worse than a doubled one, so anything uncertain is copied.
 */
export function addressForDuplicates(google: { email: string; workspaceDomain: string | null }, outlookAddress: string | null): string | null {
  const domain = canonicalAddress(google.email).split("@")[1];
  if (domain !== "gmail.com" && !google.workspaceDomain) return null;
  if (outlookAddress && domain === canonicalAddress(outlookAddress).split("@")[1]) return null;
  return google.email;
}
