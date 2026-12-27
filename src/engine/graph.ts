import { allDay, timed } from "./time.ts";
import { CALLED_OFF, type SourceEvent, type Unreadable, type When } from "./types.ts";

interface GraphTime {
  dateTime: string;
  timeZone: string;
}

interface GraphPerson {
  emailAddress?: { name?: string | null; address?: string | null } | null;
}

/** The fields Carryover asks Microsoft Graph for. */
export interface GraphEvent {
  id: string;
  type?: "singleInstance" | "occurrence" | "exception" | "seriesMaster";
  seriesMasterId?: string | null;
  originalStart?: string | null;
  subject?: string | null;
  body?: { content?: string | null } | null;
  start: GraphTime;
  end: GraphTime;
  isAllDay?: boolean;
  isCancelled?: boolean;
  showAs?: string;
  sensitivity?: string;
  location?: { displayName?: string | null } | null;
  onlineMeeting?: { joinUrl?: string | null } | null;
  isOrganizer?: boolean;
  organizer?: GraphPerson | null;
  attendees?: GraphPerson[] | null;
  responseStatus?: { response?: string | null } | null;
  isReminderOn?: boolean;
  reminderMinutesBeforeStart?: number;
  webLink?: string | null;
}

export const GRAPH_FIELDS = [
  "id",
  "type",
  "seriesMasterId",
  "originalStart",
  "subject",
  "body",
  "start",
  "end",
  "isAllDay",
  "isCancelled",
  "showAs",
  "sensitivity",
  "location",
  "onlineMeeting",
  "isOrganizer",
  "organizer",
  "attendees",
  "responseStatus",
  "isReminderOn",
  "reminderMinutesBeforeStart",
  "webLink",
].join(",");

export function readGraphEvent(raw: GraphEvent): SourceEvent | Unreadable {
  const repeats = raw.type === "occurrence" || raw.type === "exception";
  const group = (repeats && raw.seriesMasterId) || raw.id;
  const title = raw.subject?.trim() || null;

  const when = readWhen(raw);
  if (!when) return { group, title, reason: "Outlook sent a date Carryover could not read" };

  const response = raw.responseStatus?.response ?? "none";
  const organizer = raw.organizer?.emailAddress;
  const people = [raw.organizer, ...(raw.attendees ?? [])]
    .map((person) => person?.emailAddress?.address?.trim().toLowerCase())
    .filter((address): address is string => Boolean(address));

  return {
    group,
    // The original slot stays put when one date of a series is moved, so the copy moves with it.
    occurrence: repeats ? (raw.originalStart ?? raw.id) : null,
    title: (raw.isCancelled ? title?.replace(CALLED_OFF, "") : title) || "(No title)",
    when,
    status: raw.isCancelled ? "cancelled" : response === "declined" ? "declined" : "live",
    unanswered: response === "notResponded",
    tentative: response === "notResponded" || response === "tentativelyAccepted" || raw.showAs === "tentative",
    // Outlook treats "working elsewhere" as available when other people look for a free slot.
    busy: raw.showAs !== "free" && raw.showAs !== "workingElsewhere",
    isPrivate: raw.sensitivity === "private" || raw.sensitivity === "confidential" || raw.sensitivity === "personal",
    reminder: raw.isReminderOn === undefined ? "unspecified" : raw.isReminderOn ? (raw.reminderMinutesBeforeStart ?? 15) : "none",
    location: raw.location?.displayName?.trim() || null,
    joinUrl: raw.onlineMeeting?.joinUrl?.trim() || null,
    notes: raw.body?.content?.trim() || null,
    organizer: organizer && !raw.isOrganizer ? { name: organizer.name?.trim() || null, email: organizer.address?.trim() || null } : null,
    people: [...new Set(people)],
    link: raw.webLink?.trim() || null,
  };
}

function readWhen(raw: GraphEvent): When | null {
  // Requests never set a preferred zone, so Graph answers in UTC. Anything else means an
  // assumption broke, and a skipped event is better than one at the wrong hour.
  if (raw.start?.timeZone !== "UTC" || raw.end?.timeZone !== "UTC") return null;
  const start = Date.parse(`${raw.start.dateTime.slice(0, 19)}Z`);
  const end = Date.parse(`${raw.end.dateTime.slice(0, 19)}Z`);
  if (Number.isNaN(start) || Number.isNaN(end)) return null;
  if (raw.isAllDay) return allDay(raw.start.dateTime.slice(0, 10), raw.end.dateTime.slice(0, 10));
  return timed(start, end);
}
