import { looksTheSame } from "../engine/google.ts";
import { hasTitles, readIcs } from "../engine/ics.ts";
import { type Plan, type RemovalReason, type Write, addressForDuplicates, googleId, plan } from "../engine/plan.ts";
import { DAY, HOUR, MINUTE, endOf, startOf, windowFor } from "../engine/time.ts";
import type { GoogleEventBody, Link, Snapshot, SourceEvent, SyncWindow } from "../engine/types.ts";
import type { Context } from "./context.ts";
import { sha256 } from "./crypto.ts";
import { CalendarMissing, Disconnected } from "./errors.ts";
import type { Calendars } from "./google.ts";
import { HttpError } from "./http.ts";
import { LinkBroken, fetchLink, stableText } from "./link.ts";
import {
  type ActivityEntry,
  type ActivityKind,
  type Source,
  type SourcePatch,
  type User,
  acquireLease,
  addActivity,
  deleteLinks,
  getSource,
  getUser,
  listLinks,
  releaseLease,
  saveLinks,
  setGoogleState,
  updateSource,
} from "./store.ts";
import { ensureSubscription } from "./subscription.ts";
import { googleToken, microsoftToken } from "./tokens.ts";

export type Outcome = "synced" | "unchanged" | "partial" | "busy" | "stopped" | "failed";

/** Vercel stops a function at 300 seconds. Finishing early leaves time to save progress. */
const TIME_BUDGET = 230_000;
const PARALLEL_WRITES = 4;
const SAVE_EVERY = 25;
const MAX_ROUNDS = 3;

/**
 * Links have to be polled. The schedule sets the pace, once in every quarter hour at a moment of its
 * own choosing, so this only keeps two checks that land close together from both asking Outlook.
 */
const POLL_INTERVAL = 5 * MINUTE;
/** Microsoft sends notifications, so its checks are only a safety net. */
const SAFETY_INTERVAL = 6 * HOUR;
/** Doubles with every failure in a row. */
const RETRY_AFTER = 14 * MINUTE;
const LONGEST_WAIT = 6 * HOUR;
/** How long a mass disappearance must last before it is believed. */
const HOLD_TIME = 10 * MINUTE;
/** A link gets a few tries, because Outlook drops one now and then for no reason. */
const LINK_STRIKES = 4;
const WARN_AFTER = DAY;

/** Brings one Outlook calendar's copies up to date. Safe to call at any time, any number of times. */
export async function syncSource(ctx: Context, sourceId: string): Promise<Outcome> {
  const deadline = Date.now() + TIME_BUDGET;
  let outcome: Outcome = "stopped";
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const lease = await acquireLease(ctx, sourceId);
    if (!lease) return round === 0 ? "busy" : outcome;
    let behind = false;
    try {
      outcome = await syncOnce(ctx, sourceId, deadline);
    } finally {
      behind = await releaseLease(ctx, sourceId, lease);
    }
    // Something changed while this was running. Go round again instead of waiting for the next check.
    if (!behind || (outcome !== "synced" && outcome !== "unchanged")) break;
  }
  return outcome;
}

/** A dead link still gets a look now and then, because some come back without anyone's help. */
const isRunning = ({ state, kind }: Source) => state === "active" || (state === "reconnect" && kind === "link");

async function syncOnce(ctx: Context, sourceId: string, deadline: number): Promise<Outcome> {
  const source = await getSource(ctx, sourceId);
  const user = source && (await getUser(ctx, source.userId));
  if (!source || !user || !isRunning(source) || user.googleState !== "ok") return "stopped";
  try {
    return await carryOver(ctx, source, user, deadline);
  } catch (error) {
    if (!(error instanceof HttpError && error.status === 401)) return await recordFailure(ctx, source, user, error);
  }
  // An access token was turned down before its time. Drop both and go again with new ones.
  await ctx.db.query("update users set access_token = null where id = $1", [user.id]);
  await updateSource(ctx, source.id, { accessToken: null });
  try {
    return await carryOver(ctx, { ...source, accessToken: null }, { ...user, accessToken: null }, deadline);
  } catch (error) {
    return await recordFailure(ctx, source, user, error);
  }
}

async function carryOver(ctx: Context, source: Source, user: User, deadline: number): Promise<Outcome> {
  const now = ctx.now();
  const window = windowFor(now);
  const outlook = await readOutlook(ctx, source, user, window);
  const verify = source.verifyAt.getTime() <= now;

  if (outlook.fingerprint === source.fingerprint && !verify && !source.alertedAt) {
    await updateSource(ctx, source.id, { ...healthy(ctx, source), ...(await afterRead(ctx, source, outlook.accessToken)) });
    return "unchanged";
  }

  const calendars = ctx.google.calendars(await googleToken(ctx, user));
  const calendarId = source.calendarId ?? (await createCalendar(ctx, calendars, source, user));
  const links = await listLinks(ctx, source.id);
  const snapshot = outlook.snapshot();
  const isTitled = hasTitles(snapshot.events);
  // Copying that would rename everything on Google to "Busy".
  if (source.kind === "link" && source.hasTitles && !isTitled && snapshot.events.length > 2) throw new LinkBroken("The link only says when you’re busy now, without any titles");
  const result = plan({
    sourceId: source.id,
    snapshot,
    links,
    window,
    now,
    hash: sha256,
    googleAddress: source.skipDuplicates ? addressForDuplicates(user, source.kind === "microsoft" ? source.label : null) : null,
    fallbackReminder: source.fallbackReminder,
    trustMassRemoval: source.heldSince !== null && now - source.heldSince.getTime() >= HOLD_TIME,
  });

  const repairs = verify && links.length ? await findDrift(ctx, calendars, source, calendarId, result, links, window) : [];
  const done = await applyPlan(ctx, calendars, source, calendarId, result, repairs, deadline);

  const complete = !done.stoppedBy && result.held === 0;
  const copied = result.unchanged.length + done.written.size + result.held;
  if (source.settled) await addActivity(ctx, source.id, describe(result, done, repairs, source.heldSince !== null));
  else if (complete) await addActivity(ctx, source.id, [{ ...PLAIN, kind: "first", count: copied }]);

  const problems = [...snapshot.unreadable.map(({ title, reason }) => ({ title, reason })), ...done.rejected];
  await updateSource(ctx, source.id, {
    ...healthy(ctx, source),
    ...(await afterRead(ctx, source, outlook.accessToken)),
    calendarId,
    fingerprint: complete ? outlook.fingerprint : null,
    ...(complete ? {} : { nextCheckAt: new Date(now + HOLD_TIME) }),
    ...(verify && complete ? { verifyAt: new Date(now + DAY) } : {}),
    heldSince: result.held > 0 ? (source.heldSince ?? new Date(now)) : null,
    problems: problems.length ? ctx.vault.seal(JSON.stringify(problems.slice(0, 20)), `source:${source.id}`) : null,
    settled: source.settled || complete,
    hasTitles: source.hasTitles || isTitled,
    copied,
    duplicates: result.duplicates.length,
    ...(done.written.size || done.removed.size ? { changedAt: new Date(now) } : {}),
    progressDone: null,
    progressTotal: null,
  });
  if (source.alertedAt) await clearWarning(ctx, calendars, source, calendarId);
  if (done.stoppedBy && !(done.stoppedBy instanceof OutOfTime)) throw done.stoppedBy;
  return complete ? "synced" : "partial";
}

interface OutlookRead {
  /** Changes when anything in the window changes. Lets an uneventful check stop here. */
  fingerprint: string;
  snapshot: () => Snapshot;
  accessToken: string | null;
}

async function readOutlook(ctx: Context, source: Source, user: User, window: SyncWindow): Promise<OutlookRead> {
  const settings = [window.start, source.skipDuplicates, source.fallbackReminder, user.timeZone, user.email];
  if (source.kind === "link") {
    const text = await fetchLink(ctx.vault.open(source.secret, `source:${source.id}`), ctx.config.extraLinkHosts);
    return {
      fingerprint: sha256(JSON.stringify([settings, stableText(text)])),
      snapshot: () => readIcs(text, window, user.timeZone),
      accessToken: null,
    };
  }
  if (!ctx.microsoft) throw new Error("Microsoft sign-in is not set up on this server");
  const accessToken = await microsoftToken(ctx, source);
  const snapshot = await ctx.microsoft.read(accessToken, window);
  return { fingerprint: sha256(JSON.stringify([settings, snapshot])), snapshot: () => snapshot, accessToken };
}

function healthy(ctx: Context, source: Source): SourcePatch {
  return {
    checkedAt: new Date(ctx.now()),
    syncedChanges: source.changes,
    failures: 0,
    lastError: null,
    // Only then, or a sync that was running when somebody pressed Pause would undo that.
    ...(source.state === "reconnect" ? { state: "active" } : {}),
  };
}

async function afterRead(ctx: Context, source: Source, accessToken: string | null): Promise<SourcePatch> {
  const now = ctx.now();
  if (source.kind === "link" || !accessToken) return { nextCheckAt: new Date(now + POLL_INTERVAL) };
  const subscription = await ensureSubscription(ctx, source, accessToken);
  return { ...subscription.patch, nextCheckAt: new Date(now + (subscription.live ? SAFETY_INTERVAL : POLL_INTERVAL)) };
}

async function createCalendar(ctx: Context, calendars: Calendars, source: Source, user: User): Promise<string> {
  const others = await ctx.db.query("select 1 from sources where user_id = $1 and calendar_id is not null", [user.id]);
  const calendarId = await calendars.create({
    summary: others.length ? `Outlook (${source.label})` : "Outlook",
    description: "Kept in step with Outlook by Carryover. Make changes in Outlook, because edits here get overwritten.",
    timeZone: user.timeZone,
  });
  // Saved straight away, so a crash after this point doesn't leave a second calendar behind.
  await updateSource(ctx, source.id, { calendarId });
  return calendarId;
}

/** Once a day, look at what is really on Google and put back anything edited or deleted by hand. */
async function findDrift(ctx: Context, calendars: Calendars, source: Source, calendarId: string, result: Plan, links: Link[], window: SyncWindow): Promise<Write[]> {
  const onGoogle = await calendars.list(calendarId, source.id, Math.max(window.start + DAY, ctx.now()));
  const known = new Set([...links.map(({ id }) => id), ...result.writes.map(({ id }) => id)]);
  for (const id of onGoogle.keys()) if (!known.has(id)) await calendars.remove(calendarId, id);
  return result.unchanged.filter(({ id, body, event }) => {
    if (endOf(event.when) <= ctx.now()) return false;
    const copy = onGoogle.get(id);
    return !copy || !looksTheSame(body, copy);
  });
}

class OutOfTime extends Error {}

interface Done {
  written: Set<string>;
  removed: Set<string>;
  /** Titles of events that no longer exist in Outlook, read off the copy before it goes. */
  titles: Map<string, string | null>;
  rejected: { title: string | null; reason: string }[];
  stoppedBy: unknown;
}

async function applyPlan(ctx: Context, calendars: Calendars, source: Source, calendarId: string, result: Plan, repairs: Write[], deadline: number): Promise<Done> {
  const now = ctx.now();
  const done: Done = { written: new Set(), removed: new Set(), titles: new Map(), rejected: [], stoppedBy: null };
  let unsaved: { save: Link[]; drop: string[] } = { save: [], drop: [...result.forget] };

  // Soonest first, so a long first sync shows this week before next spring.
  const urgency = ({ event }: Write) => (endOf(event.when) < now ? Number.MAX_SAFE_INTEGER : startOf(event.when));
  const writes = [...result.writes, ...repairs].sort((a, b) => urgency(a) - urgency(b));
  const jobs: (() => Promise<void>)[] = [
    ...writes.map((write) => async () => {
      try {
        await calendars.put(calendarId, write.id, write.body, write.previous !== null);
      } catch (error) {
        // Google refusing one odd event shouldn't hold up the rest.
        if (!(error instanceof HttpError && error.status === 400)) throw error;
        done.rejected.push({ title: write.event.title, reason: "Google would not accept this event" });
        return;
      }
      done.written.add(write.id);
      unsaved.save.push({ id: write.id, group: write.group, hash: write.hash, start: startOf(write.event.when), end: endOf(write.event.when) });
    }),
    ...result.removals.map(({ link, reason }) => async () => {
      if (reason === "gone" && !done.titles.has(link.group)) {
        done.titles.set(link.group, null);
        done.titles.set(link.group, await calendars.titleOf(calendarId, link.id));
      }
      await calendars.remove(calendarId, link.id);
      done.removed.add(link.id);
      unsaved.drop.push(link.id);
    }),
  ];

  let finished = 0;
  const save = async () => {
    const batch = unsaved;
    unsaved = { save: [], drop: [] };
    await saveLinks(ctx, source.id, batch.save);
    await deleteLinks(ctx, source.id, batch.drop);
    if (jobs.length >= SAVE_EVERY) await updateSource(ctx, source.id, { progressDone: finished, progressTotal: jobs.length });
  };
  if (jobs.length >= SAVE_EVERY) await updateSource(ctx, source.id, { progressDone: 0, progressTotal: jobs.length });

  let next = 0;
  let saving = Promise.resolve();
  const worker = async () => {
    while (next < jobs.length && !done.stoppedBy) {
      if (Date.now() > deadline) {
        done.stoppedBy ??= new OutOfTime();
        return;
      }
      const job = jobs[next++]!;
      try {
        await job();
        if (++finished % SAVE_EVERY === 0) await (saving = saving.then(save));
      } catch (error) {
        done.stoppedBy ??= error;
      }
    }
  };
  await Promise.all(Array.from({ length: PARALLEL_WRITES }, worker));
  await saving;
  await save();
  return done;
}

const REMOVED_AS: Record<RemovalReason, ActivityKind> = { cancelled: "cancelled", declined: "declined", duplicate: "duplicate", gone: "removed" };

const PLAIN = { title: null, count: 1, startsAt: null, movedFrom: null, allDay: false } as const;

/** Turns what happened into lines a person can read, with a whole series on one line. */
function describe(result: Plan, done: Done, repairs: Write[], wasHeld: boolean): ActivityEntry[] {
  const entries = new Map<string, ActivityEntry>();
  const add = (kind: ActivityKind, group: string, event: Pick<SourceEvent, "title" | "when"> | null, startsAt: number, movedFrom: number | null, title = event?.title ?? null) => {
    const key = `${kind}:${group}`;
    const entry = entries.get(key);
    if (entry) {
      entry.count++;
      if (startsAt < (entry.startsAt ?? Infinity)) Object.assign(entry, { startsAt, movedFrom });
    } else {
      entries.set(key, { kind, title, count: 1, startsAt, movedFrom, allDay: event?.when.allDay ?? false });
    }
  };

  for (const { id, group, event, previous } of result.writes) {
    if (!done.written.has(id)) continue;
    const startsAt = startOf(event.when);
    const moved = previous !== null && (previous.start !== startsAt || previous.end !== endOf(event.when));
    add(previous === null ? "added" : moved ? "moved" : "updated", group, event, startsAt, moved ? previous.start : null);
  }
  for (const { id, group, event } of repairs) if (done.written.has(id)) add("restored", group, event, startOf(event.when), null);
  for (const { link, reason, event } of result.removals) {
    if (done.removed.has(link.id)) add(REMOVED_AS[reason], link.group, event, link.start, null, event?.title ?? done.titles.get(link.group) ?? null);
  }

  // A new reminder setting touches every event at once. One line says that better than fifty.
  const updated = [...entries].filter(([, { kind }]) => kind === "updated");
  if (updated.length > 5) {
    for (const [key] of updated) entries.delete(key);
    entries.set("refreshed", { ...PLAIN, kind: "refreshed", count: updated.reduce((sum, [, { count }]) => sum + count, 0) });
  }

  const list = [...entries.values()].sort((a, b) => (b.startsAt ?? 0) - (a.startsAt ?? 0)).slice(-50);
  return result.held && !wasHeld ? [...list, { ...PLAIN, kind: "held", count: result.held }] : list;
}

async function recordFailure(ctx: Context, source: Source, user: User, error: unknown): Promise<Outcome> {
  const now = ctx.now();
  const clear: SourcePatch = { progressDone: null, progressTotal: null };

  if (error instanceof Disconnected && error.side === "google") {
    // With no way to write to the calendar, the dashboard is the only place left to say so.
    await setGoogleState(ctx, user.id, "reconnect");
    await updateSource(ctx, source.id, { ...clear, lastError: error.message });
    return "stopped";
  }
  if (error instanceof CalendarMissing) {
    // Deleting the calendar may be how someone says stop, so it is never recreated without asking.
    await updateSource(ctx, source.id, { ...clear, state: "calendar_missing", lastError: error.message });
    return "stopped";
  }

  const failures = source.failures + 1;
  if (error instanceof Disconnected || (error instanceof LinkBroken && failures >= LINK_STRIKES)) {
    await updateSource(ctx, source.id, { ...clear, state: "reconnect", failures, lastError: error.message, nextCheckAt: new Date(now + LONGEST_WAIT) });
    if (source.state === "active") await addActivity(ctx, source.id, [{ ...PLAIN, kind: "disconnected" }]);
    await warn(ctx, source, user, "Outlook stopped syncing", `${error.message}. Open Carryover to reconnect. Your existing copies stay where they are.`);
    return "failed";
  }

  console.error("Sync failed", { source: source.id, failures, error: error instanceof Error ? `${error.name}: ${error.message}` : String(error) });
  const wait = Math.min(RETRY_AFTER * 2 ** Math.min(failures - 1, 6), LONGEST_WAIT);
  const lastError = source.state === "reconnect" ? source.lastError : explainFailure(error);
  await updateSource(ctx, source.id, { ...clear, failures, lastError, nextCheckAt: new Date(now + wait) });
  const lastGood = (source.checkedAt ?? source.createdAt).getTime();
  if (now - lastGood > WARN_AFTER) await warn(ctx, source, user, "Outlook hasn’t synced for a day", "Carryover keeps trying on its own. Open it to see what is wrong.");
  return "failed";
}

function explainFailure(error: unknown): string {
  if (error instanceof LinkBroken) return `${error.message}. Trying again soon.`;
  if (error instanceof HttpError && error.isTemporary) return "Outlook or Google didn’t answer. Trying again soon.";
  return "Something went wrong. Trying again soon.";
}

export const warningId = (sourceId: string) => googleId(sourceId, { group: "carryover-warning", occurrence: null }, sha256);

/** Puts the bad news on the calendar, since that is the one place it is sure to be seen. */
async function warn(ctx: Context, source: Source, user: User, summary: string, details: string): Promise<void> {
  if (source.alertedAt || !source.calendarId) return;
  const start = nextWakingMoment(ctx.now(), user.timeZone);
  const body: GoogleEventBody = {
    summary,
    description: `${details}\n\n${ctx.config.appUrl}/app`,
    location: `${ctx.config.appUrl}/app`,
    start: { dateTime: new Date(start).toISOString(), date: null },
    end: { dateTime: new Date(start + 15 * MINUTE).toISOString(), date: null },
    status: "confirmed",
    transparency: "transparent",
    visibility: "default",
    reminders: { useDefault: false, overrides: [{ method: "popup", minutes: 0 }] },
    extendedProperties: { private: { carryover: "warning" } },
  };
  try {
    await ctx.google.calendars(await googleToken(ctx, user)).put(source.calendarId, warningId(source.id), body, false);
    await updateSource(ctx, source.id, { alertedAt: new Date(ctx.now()) });
  } catch (error) {
    console.error("Could not leave a warning on the calendar", error instanceof Error ? error.message : error);
  }
}

async function clearWarning(ctx: Context, calendars: Calendars, source: Source, calendarId: string): Promise<void> {
  await calendars.remove(calendarId, warningId(source.id));
  await updateSource(ctx, source.id, { alertedAt: null });
  await addActivity(ctx, source.id, [{ ...PLAIN, kind: "reconnected" }]);
}

/** Ten minutes from now, or nine in the morning if that would buzz a phone at night. */
export function nextWakingMoment(now: number, timeZone: string): number {
  const soon = Math.ceil((now + 10 * MINUTE) / (5 * MINUTE)) * 5 * MINUTE;
  const hourAt = (instant: number) => Number(new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", hourCycle: "h23" }).format(instant));
  let moment = soon;
  if (hourAt(moment) >= 9 && hourAt(moment) < 21) return moment;
  moment = Math.ceil(moment / (15 * MINUTE)) * 15 * MINUTE;
  while (hourAt(moment) !== 9) moment += 15 * MINUTE;
  return moment;
}
