import { addressForDuplicates } from "../engine/plan.ts";
import { DAY, HOUR, MINUTE } from "../engine/time.ts";
import type { Context } from "../server/context.ts";
import { type Activity, type Source, type User, listActivity, listSources } from "../server/store.ts";
import type { DashboardView, FeedDay, FeedEntry, Health, LatestChange, SourceView } from "../ui/types.ts";

const FEED_LENGTH = 40;

export async function dashboardView(ctx: Context, user: User): Promise<DashboardView> {
  const [sources, activity] = await Promise.all([listSources(ctx, user.id), listActivity(ctx, user.id, FEED_LENGTH)]);
  const now = ctx.now();
  const clock = new Clock(user.timeZone, now);
  const views = sources.map((source) => sourceView(ctx, user, source, clock));
  return {
    email: user.email,
    ...headline(user, sources, views, clock),
    needsGoogle: user.googleState === "reconnect",
    isBusy: views.some(({ health }) => health === "syncing"),
    canCheck: views.some(({ health }) => ["fine", "syncing", "holding", "retrying"].includes(health)),
    sources: views,
    latest: latestChange(activity, clock),
    feed: feedDays(activity, clock),
  };
}

/** Writes times the way the person's own calendar would. */
export class Clock {
  readonly #zone: string;
  readonly now: number;

  constructor(zone: string, now: number) {
    this.#zone = zone;
    this.now = now;
  }

  #format(at: number, options: Intl.DateTimeFormatOptions, allDay = false): string {
    // All-day events are plain dates kept at midnight UTC. Reading them anywhere else could shift the day.
    return new Intl.DateTimeFormat("en-US", { ...options, timeZone: allDay ? "UTC" : this.#zone }).format(at);
  }

  time(at: number): string {
    return this.#format(at, { hour: "numeric", minute: "2-digit" });
  }

  #dayKey(at: number): string {
    return this.#format(at, { year: "numeric", month: "2-digit", day: "2-digit" });
  }

  day(at: number): string {
    if (this.#dayKey(at) === this.#dayKey(this.now)) return "Today";
    if (this.#dayKey(at) === this.#dayKey(this.now - DAY)) return "Yesterday";
    return this.#format(at, { weekday: "long", month: "long", day: "numeric" });
  }

  event(at: number, allDay: boolean): string {
    const isFar = Math.abs(at - this.now) > 300 * DAY;
    const date = this.#format(at, { weekday: "short", month: "short", day: "numeric", ...(isFar ? { year: "numeric" } : {}) }, allDay);
    return allDay ? date : `${date}, ${this.time(at)}`;
  }

  ago(at: number): string {
    const minutes = Math.floor((this.now - at) / MINUTE);
    if (minutes < 1) return "just now";
    if (minutes < 60) return count(minutes, "minute") + " ago";
    if (minutes < 24 * 60) return count(Math.floor(minutes / 60), "hour") + " ago";
    return count(Math.floor(minutes / (24 * 60)), "day") + " ago";
  }
}

const numbers = new Intl.NumberFormat("en-US");

export function count(amount: number, noun: string): string {
  return `${numbers.format(amount)} ${noun}${amount === 1 ? "" : "s"}`;
}

function healthOf(source: Source, user: User): Health {
  if (source.state === "reconnect") return "outlook";
  if (source.state === "calendar_missing") return "calendar";
  if (source.state === "paused") return "paused";
  if (user.googleState === "reconnect") return "waiting";
  if (source.failures > 0) return "retrying";
  if (source.progressTotal !== null || source.checkedAt === null || source.changes > source.syncedChanges) return "syncing";
  return source.heldSince ? "holding" : "fine";
}

function sourceView(ctx: Context, user: User, source: Source, clock: Clock): SourceView {
  const health = healthOf(source, user);
  const problems = source.problems ? (JSON.parse(ctx.vault.open(source.problems, `source:${source.id}`)) as { title: string | null; reason: string }[]) : [];
  return {
    id: source.id,
    kind: source.kind,
    label: source.label,
    health,
    ...statusOf(source, health, clock),
    progress: source.progressTotal !== null ? { done: source.progressDone ?? 0, total: source.progressTotal } : null,
    copied: source.copied,
    duplicates: source.duplicates,
    spotsDuplicates: source.kind === "microsoft" && addressForDuplicates(user, source.label) !== null,
    skipDuplicates: source.skipDuplicates,
    fallbackReminder: source.fallbackReminder,
    problems: problems.map(({ title, reason }) => ({ title: title ?? "An event without a title", reason })),
  };
}

function statusOf(source: Source, health: Health, clock: Clock): { status: string; detail: string | null } {
  const checked = source.checkedAt ? `Checked ${clock.ago(source.checkedAt.getTime())}` : "Not checked yet";
  switch (health) {
    case "outlook":
      return source.kind === "link"
        ? { status: "The calendar link stopped working", detail: `${source.lastError ?? "It was unpublished or replaced"}. Publish the calendar again in Outlook, with “Can view all details”, and paste its link here. Your copies stay where they are. If the old link comes back, syncing carries on by itself.` }
        : { status: "Outlook needs a new sign-in", detail: "Microsoft ended Carryover’s access, often after a password change. Sign in once and it picks up where it stopped. Your copies stay where they are." };
    case "calendar":
      return { status: "Its Google calendar was deleted", detail: "Carryover stopped, in case you meant it. Make a new calendar to carry on, or disconnect this one." };
    case "paused":
      return { status: "Paused", detail: "The copies stay as they are until you resume." };
    case "waiting":
      return { status: "Waiting for your Google sign-in", detail: null };
    case "retrying":
      return { status: `Trying again by ${clock.time(latestCheck(source.nextCheckAt.getTime(), clock.now))}`, detail: `${source.lastError ?? "Something went wrong."} Your copies are safe in the meantime.` };
    case "syncing":
      return { status: source.settled ? "Copying the latest changes" : "Copying your calendar for the first time", detail: source.settled ? null : "Soonest events go first. You can close this page." };
    case "holding":
      return { status: checked, detail: "Most of this calendar vanished from Outlook at once. That is often a glitch, so the copies stay until a second look agrees." };
    case "fine":
      return { status: checked, detail: null };
  }
}

/**
 * One scheduled check starts somewhere in every quarter hour. The one in the current quarter may
 * already be over, so the end of the next quarter is the earliest time that is safe to promise.
 */
export function latestCheck(due: number, now: number): number {
  const quarter = 15 * MINUTE;
  return (Math.floor(Math.max(due, now) / quarter) + 2) * quarter;
}

function headline(user: User, sources: Source[], views: SourceView[], clock: Clock): Pick<DashboardView, "title" | "subtitle"> {
  const has = (health: Health) => views.find((view) => view.health === health);
  if (user.googleState === "reconnect") return { title: "Google needs a new sign-in", subtitle: "Carryover lost access to your Google calendar, so nothing is being copied. Sign in once and it catches up by itself." };
  if (!sources.length) return { title: "Now point it at Outlook", subtitle: "One more step, and it runs by itself from then on." };
  const outlook = has("outlook");
  if (outlook) return { title: outlook.kind === "link" ? "Outlook needs a new link" : "Outlook needs a new sign-in", subtitle: "Nothing on Google was removed. Reconnect and it catches up by itself." };
  if (has("calendar")) return { title: "A Google calendar is missing", subtitle: "Someone deleted the calendar Carryover writes to. Decide below what happens next." };
  const syncing = has("syncing");
  if (syncing) {
    const { progress } = syncing;
    return { title: progress ? `${numbers.format(progress.done)} of ${numbers.format(progress.total)} copied` : "Reading your Outlook calendar", subtitle: "This runs on the server, so you can close the page." };
  }
  if (has("retrying")) return { title: "Waiting for an answer", subtitle: "Outlook or Google didn’t reply. Carryover keeps trying, and nothing gets removed in the meantime." };
  if (views.every(({ health }) => health === "paused")) return { title: "Syncing is paused", subtitle: "Resume below to bring Google up to date." };

  const active = sources.filter(({ state }) => state === "active");
  const oldest = Math.min(...active.map(({ checkedAt }) => checkedAt?.getTime() ?? clock.now));
  const nextLook = Math.min(...active.map(({ nextCheckAt }) => nextCheckAt.getTime()));
  const copied = active.reduce((sum, source) => sum + source.copied, 0);
  const listens = active.every((source) => source.kind === "microsoft" && (source.subscriptionExpiresAt?.getTime() ?? 0) > clock.now);
  const next = listens || nextLook - clock.now > HOUR ? "Microsoft sends word when something changes." : `The next look is by ${clock.time(latestCheck(nextLook, clock.now))}.`;
  return { title: "Google is up to date", subtitle: `${copied ? `${count(copied, "event")} copied` : "No events to copy yet"}. Checked ${clock.ago(oldest)}. ${next}` };
}

const VERBS: Record<Activity["kind"], string> = {
  first: "Copied",
  added: "Added",
  moved: "Moved",
  updated: "Updated",
  refreshed: "Updated",
  cancelled: "Removed",
  declined: "Removed",
  removed: "Removed",
  duplicate: "Removed",
  restored: "Put back",
  held: "Kept",
  disconnected: "Lost access to Outlook",
  reconnected: "Reconnected to Outlook",
};

/** Why a copy went away. */
const GONE: Partial<Record<Activity["kind"], string>> = {
  cancelled: "canceled in Outlook",
  declined: "you declined it",
  removed: "no longer in Outlook",
  duplicate: "already on your own calendar",
};

const NOTES: Partial<Record<Activity["kind"], string>> = {
  ...Object.fromEntries(Object.entries(GONE).map(([kind, reason]) => [kind, `, ${reason}`])),
  first: " the first time through",
  updated: ", new details",
  refreshed: " with new details",
  restored: ", it was changed on Google",
  held: " until Outlook is checked again",
};

function feedEntry(item: Activity, clock: Clock): FeedEntry {
  const isEmpty = item.kind === "first" && item.count === 0;
  const isWhole = item.kind === "first" || item.kind === "held" || item.kind === "refreshed";
  const more = !isWhole && item.count > 1 ? ` and ${count(item.count - 1, "more date")}` : "";
  return {
    id: item.id,
    at: clock.time(item.at),
    verb: isEmpty ? "Connected" : VERBS[item.kind],
    title: isEmpty ? "" : isWhole ? count(item.count, "event") : item.kind === "disconnected" || item.kind === "reconnected" ? "" : (item.title ?? "An event without a title"),
    note: isEmpty ? "with no events to copy yet" : more + (NOTES[item.kind] ?? "") || null,
    before: item.movedFrom !== null && item.movedFrom !== item.startsAt ? clock.event(item.movedFrom, item.allDay) : null,
    when: item.startsAt === null ? null : clock.event(item.startsAt, item.allDay),
    isGone: item.kind in GONE,
  };
}

function feedDays(activity: Activity[], clock: Clock): FeedDay[] {
  const days: FeedDay[] = [];
  for (const item of activity) {
    const label = clock.day(item.at);
    if (days.at(-1)?.label !== label) days.push({ label, entries: [] });
    days.at(-1)!.entries.push(feedEntry(item, clock));
  }
  return days;
}

/** The newest change to a single event, which the dashboard shows as a pair of calendar blocks. */
function latestChange(activity: Activity[], clock: Clock): LatestChange | null {
  const item = activity.find(({ title, startsAt }) => title !== null && startsAt !== null);
  if (!item) return null;
  const { title, before, when } = feedEntry(item, clock);
  const reason = GONE[item.kind];
  return {
    title,
    before,
    when: when!,
    at: `${clock.day(item.at)}, ${clock.time(item.at)}`,
    gone: reason ? reason[0]!.toUpperCase() + reason.slice(1) : null,
    isOver: item.kind === "cancelled" || item.kind === "removed",
  };
}
