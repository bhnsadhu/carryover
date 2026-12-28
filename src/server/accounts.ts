import { hasTitles, readIcs } from "../engine/ics.ts";
import { DAY, MINUTE, endOf, isTimeZone, startOf, windowFor } from "../engine/time.ts";
import type { Context } from "./context.ts";
import { randomToken, sha256 } from "./crypto.ts";
import { UserError } from "./errors.ts";
import { CALENDAR_SCOPE, type GoogleProfile } from "./google.ts";
import { forLog } from "./http.ts";
import { LinkBroken, calendarName, cleanLink, fetchLink } from "./link.ts";
import type { Tokens } from "./oauth.ts";
import { type Source, type SourceKind, type User, getSource, getUser, listSources, updateSource } from "./store.ts";
import { googleToken, microsoftToken } from "./tokens.ts";

const SESSION_LENGTH = 60 * DAY;
const MAX_SOURCES = 5;

/** Null means Google didn't include lasting access, so the consent screen has to be shown again. */
export async function signIn(ctx: Context, { tokens, profile }: { tokens: Tokens; profile: GoogleProfile }, timeZone: string | null): Promise<string | null> {
  const { db, vault, config } = ctx;
  if (!tokens.scopes.includes(CALENDAR_SCOPE)) {
    throw new UserError("calendar_box", "Google signed you in without the calendar permission. Try again and check the calendar box.");
  }
  const zone = timeZone && isTimeZone(timeZone) ? timeZone : null;
  const existing = (await db.query<{ id: string; refresh: string | null; state: string }>("select id, refresh_token as refresh, google_state as state from users where google_sub = $1", [profile.sub]))[0];
  if (!tokens.refreshToken && (!existing?.refresh || existing.state !== "ok")) return null;
  if (!existing) {
    const [{ count }] = (await db.query<{ count: number }>("select count(*)::int as count from users")) as [{ count: number }];
    if (count >= config.maxAccounts) {
      // Nothing gets stored, so the access Google just gave goes straight back.
      await quietly("hand back unused access", () => ctx.google.revoke(tokens.refreshToken ?? tokens.accessToken));
      throw new UserError("full", "Carryover runs on free hosting and has no room for new accounts right now.");
    }
  }

  const id = existing?.id ?? crypto.randomUUID();
  const context = `google:${id}`;
  await db.query(
    `insert into users (id, google_sub, email, workspace_domain, time_zone, refresh_token, access_token, access_expires_at)
     values ($1, $2, $3, $4, coalesce($5, 'UTC'), $6, $7, $8)
     on conflict (google_sub) do update set email = excluded.email, workspace_domain = excluded.workspace_domain,
       time_zone = coalesce($5, users.time_zone), refresh_token = coalesce(excluded.refresh_token, users.refresh_token),
       access_token = excluded.access_token, access_expires_at = excluded.access_expires_at, google_state = 'ok'`,
    [id, profile.sub, profile.email, profile.workspaceDomain, zone, tokens.refreshToken && vault.seal(tokens.refreshToken, context), vault.seal(tokens.accessToken, context), new Date(tokens.expiresAt)],
  );
  if (existing && existing.state !== "ok") await db.query("update sources set changes = changes + 1, failures = 0, last_error = null where user_id = $1", [id]);
  return id;
}

export async function startSession({ db, now }: Context, userId: string): Promise<{ token: string; expiresAt: number }> {
  const token = randomToken();
  const expiresAt = now() + SESSION_LENGTH;
  // Only a hash is stored, so reading the database is not enough to sign in as anyone.
  await db.query("insert into sessions (token_hash, user_id, expires_at) values ($1, $2, $3)", [sha256(token), userId, new Date(expiresAt)]);
  return { token, expiresAt };
}

export async function sessionUser(ctx: Context, token: string | undefined): Promise<User | null> {
  if (!token) return null;
  const rows = await ctx.db.query<{ userId: string }>(`select user_id as "userId" from sessions where token_hash = $1 and expires_at > $2`, [sha256(token), new Date(ctx.now())]);
  return rows[0] ? getUser(ctx, rows[0].userId) : null;
}

export async function endSession({ db }: Context, token: string): Promise<void> {
  await db.query("delete from sessions where token_hash = $1", [sha256(token)]);
}

export interface LinkPreview {
  sourceId: string;
  upcoming: number;
  next: { title: string; startsAt: number; allDay: boolean } | null;
  /** Outlook published only free/busy blocks, so there are no titles to copy. */
  availabilityOnly: boolean;
}

/** Checks a pasted link by reading it, then starts syncing it. With `replaces`, mends a broken one. */
export async function connectLink(ctx: Context, user: User, input: string, replaces?: string): Promise<LinkPreview> {
  const link = cleanLink(input, ctx.config.extraLinkHosts);
  let text: string;
  try {
    text = await fetchLink(link, ctx.config.extraLinkHosts);
  } catch (error) {
    if (error instanceof LinkBroken) throw new UserError("link_broken", `${error.message}. Check that the calendar is still published, then copy the ICS link again.`);
    throw new UserError("link_unreachable", "Outlook didn’t answer. Wait a minute and try again.");
  }
  let events;
  try {
    events = readIcs(text, windowFor(ctx.now()), user.timeZone).events;
  } catch {
    throw new UserError("link_unreadable", "Outlook sent a calendar that couldn’t be read. Try publishing it again.");
  }

  const host = new URL(link);
  // Work and school links carry the organization's domain in their path.
  const organization = decodeURIComponent(host.pathname).match(/\/[^/@]+@([^/]+)\//)?.[1];
  const name = calendarName(text);
  const label = [name && name !== "Calendar" ? name : null, organization ?? "calendar link"].filter(Boolean).join(", ");
  const sourceId = await saveSource(ctx, user, { kind: "link", label, identity: link, secret: link, replaces });

  const upcoming = events.filter((event) => event.status === "live" && endOf(event.when) > ctx.now()).sort((a, b) => startOf(a.when) - startOf(b.when));
  const next = upcoming.find((event) => startOf(event.when) >= ctx.now()) ?? null;
  return {
    sourceId,
    upcoming: upcoming.length,
    next: next && { title: next.title, startsAt: startOf(next.when), allDay: next.when.allDay },
    availabilityOnly: upcoming.length > 2 && !hasTitles(upcoming),
  };
}

export async function connectMicrosoft(ctx: Context, user: User, { tokens, account }: { tokens: Tokens; account: { id: string; email: string } }): Promise<string> {
  if (!tokens.refreshToken) throw new UserError("microsoft_offline", "Microsoft didn’t allow lasting access. Try again and accept every permission.");
  return saveSource(ctx, user, { kind: "microsoft", label: account.email, identity: account.id, secret: tokens.refreshToken });
}

interface NewSource {
  kind: SourceKind;
  label: string;
  identity: string;
  secret: string;
  replaces?: string | undefined;
}

async function saveSource(ctx: Context, user: User, { kind, label, identity, secret, replaces }: NewSource): Promise<string> {
  const { db, vault } = ctx;
  const fingerprint = sha256(`${kind}:${identity}`);
  const sources = await db.query<{ id: string; identity: string; kind: SourceKind }>("select id, identity, kind from sources where user_id = $1", [user.id]);
  const known = sources.find((source) => source.identity === fingerprint) ?? sources.find((source) => source.id === replaces && source.kind === kind);
  if (!known && sources.length >= MAX_SOURCES) throw new UserError("too_many", `You can connect up to ${MAX_SOURCES} Outlook calendars.`);

  const id = known?.id ?? crypto.randomUUID();
  const sealed = vault.seal(secret, `source:${id}`);
  if (known) {
    // Same row and same Google calendar, so reconnecting picks up where it stopped. Whoever pastes a link
    // without titles has been told so, and it then counts as good enough.
    await db.query(
      `update sources set secret = $2, label = $3, identity = $4, access_token = null, access_expires_at = null, failures = 0, last_error = null, has_titles = false,
         state = case when state = 'calendar_missing' then state else 'active' end, changes = changes + 1, next_check_at = $5 where id = $1`,
      [id, sealed, label, fingerprint, new Date(ctx.now())],
    );
  } else {
    await db.query("insert into sources (id, user_id, kind, label, identity, secret, next_check_at, verify_at) values ($1, $2, $3, $4, $5, $6, $7, $7)", [id, user.id, kind, label, fingerprint, sealed, new Date(ctx.now())]);
  }
  return id;
}

/** Every change below goes through this, so nobody can touch a calendar that isn't theirs. */
export async function ownSource(ctx: Context, user: User, sourceId: string): Promise<Source> {
  const source = /^[0-9a-f-]{36}$/.test(sourceId) ? await getSource(ctx, sourceId) : null;
  if (!source || source.userId !== user.id) throw new UserError("not_found", "That calendar is no longer connected.");
  return source;
}

export async function changeSettings(ctx: Context, source: Source, settings: { skipDuplicates: boolean; fallbackReminder: number | null }): Promise<void> {
  const reminder = settings.fallbackReminder;
  if (reminder !== null && !(Number.isInteger(reminder) && reminder >= 0 && reminder <= 1440)) throw new UserError("bad_reminder", "Pick one of the listed reminder times.");
  await updateSource(ctx, source.id, settings);
  await wake(ctx, source.id);
}

export async function pause(ctx: Context, source: Source): Promise<void> {
  if (source.state === "active") await updateSource(ctx, source.id, { state: "paused" });
}

export async function resume(ctx: Context, source: Source): Promise<void> {
  if (source.state !== "paused") return;
  await updateSource(ctx, source.id, { state: "active" });
  await wake(ctx, source.id);
}

/** Starts again with a fresh Google calendar after the old one was deleted. */
export async function recreateCalendar(ctx: Context, source: Source): Promise<void> {
  if (source.state !== "calendar_missing") return;
  await ctx.db.query("delete from links where source_id = $1", [source.id]);
  await updateSource(ctx, source.id, { state: "active", calendarId: null, fingerprint: null, settled: false, heldSince: null, alertedAt: null, lastError: null, failures: 0 });
  await wake(ctx, source.id);
}

/**
 * Someone pressed the button, so look at both sides: Outlook for changes, and Google for copies
 * that were edited or deleted there. Answers which calendars now need a sync.
 */
export async function checkNow(ctx: Context, user: User): Promise<string[]> {
  const at = ctx.now();
  const rows = await ctx.db.query<{ id: string }>(
    // A double press shouldn't cost a second trip to Outlook.
    `update sources set changes = changes + 1, verify_at = $2
     where user_id = $1 and state = 'active' and (failures > 0 or checked_at is null or checked_at < $3) returning id`,
    [user.id, new Date(at), new Date(at - MINUTE / 6)],
  );
  return rows.map(({ id }) => id);
}

async function wake({ db, now }: Context, sourceId: string): Promise<void> {
  await db.query("update sources set changes = changes + 1, next_check_at = $2 where id = $1", [sourceId, new Date(now())]);
}

/** Answers false when Google wouldn't delete the calendar, so the person can be told instead of finding out. */
export async function disconnect(ctx: Context, user: User, source: Source, { deleteCalendar }: { deleteCalendar: boolean }): Promise<boolean> {
  // Remove the row first. If a provider call below fails, syncing has still stopped.
  await ctx.db.query("delete from sources where id = $1", [source.id]);
  if (source.kind === "microsoft" && source.subscriptionId && ctx.microsoft) {
    await quietly("end change notifications", async () => ctx.microsoft!.unsubscribe(await microsoftToken(ctx, source), source.subscriptionId!));
  }
  if (!deleteCalendar || !source.calendarId) return true;
  return quietly("delete the Google calendar", async () => ctx.google.calendars(await googleToken(ctx, user)).delete(source.calendarId!));
}

/** The account goes whatever happens. Answers false when a calendar had to stay behind on Google. */
export async function deleteAccount(ctx: Context, user: User, options: { deleteCalendars: boolean }): Promise<boolean> {
  let isAllGone = true;
  for (const source of await listSources(ctx, user.id)) {
    isAllGone = (await disconnect(ctx, user, source, { deleteCalendar: options.deleteCalendars })) && isAllGone;
  }
  if (user.refreshToken) await quietly("revoke Google access", () => ctx.google.revoke(ctx.vault.open(user.refreshToken!, `google:${user.id}`)));
  await ctx.db.query("delete from users where id = $1", [user.id]);
  return isAllGone;
}

/** For steps that must not stop what comes after them. Answers whether it worked. */
async function quietly(task: string, run: () => Promise<unknown>): Promise<boolean> {
  try {
    await run();
    return true;
  } catch (error) {
    console.error(`Could not ${task}:`, forLog(error));
    return false;
  }
}
