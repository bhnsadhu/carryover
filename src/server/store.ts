import type { Link } from "../engine/types.ts";
import type { Context } from "./context.ts";

export type SourceKind = "microsoft" | "link";
export type SourceState = "active" | "paused" | "reconnect" | "calendar_missing";

export interface User {
  id: string;
  email: string;
  workspaceDomain: string | null;
  timeZone: string;
  refreshToken: string | null;
  accessToken: string | null;
  accessExpiresAt: Date | null;
  googleState: "ok" | "reconnect";
}

export interface Source {
  id: string;
  userId: string;
  kind: SourceKind;
  label: string;
  secret: string;
  accessToken: string | null;
  accessExpiresAt: Date | null;
  calendarId: string | null;
  state: SourceState;
  skipDuplicates: boolean;
  fallbackReminder: number | null;
  changes: number;
  syncedChanges: number;
  verifyAt: Date;
  nextCheckAt: Date;
  fingerprint: string | null;
  heldSince: Date | null;
  settled: boolean;
  hasTitles: boolean;
  failures: number;
  lastError: string | null;
  problems: string | null;
  alertedAt: Date | null;
  subscriptionId: string | null;
  subscriptionExpiresAt: Date | null;
  progressDone: number | null;
  progressTotal: number | null;
  copied: number;
  duplicates: number;
  checkedAt: Date | null;
  changedAt: Date | null;
  createdAt: Date;
}

const USER = `id, email, workspace_domain as "workspaceDomain", time_zone as "timeZone", refresh_token as "refreshToken",
  access_token as "accessToken", access_expires_at as "accessExpiresAt", google_state as "googleState"`;

const SOURCE = `id, user_id as "userId", kind, label, secret, access_token as "accessToken", access_expires_at as "accessExpiresAt",
  calendar_id as "calendarId", state, skip_duplicates as "skipDuplicates", fallback_reminder as "fallbackReminder",
  changes::int as changes, synced_changes::int as "syncedChanges", verify_at as "verifyAt", next_check_at as "nextCheckAt", fingerprint,
  held_since as "heldSince", settled, has_titles as "hasTitles", failures, last_error as "lastError", problems, alerted_at as "alertedAt",
  subscription_id as "subscriptionId", subscription_expires_at as "subscriptionExpiresAt",
  progress_done as "progressDone", progress_total as "progressTotal", copied, duplicates,
  checked_at as "checkedAt", changed_at as "changedAt", created_at as "createdAt"`;

export async function getUser({ db }: Context, id: string): Promise<User | null> {
  return (await db.query<User>(`select ${USER} from users where id = $1`, [id]))[0] ?? null;
}

export async function getSource({ db }: Context, id: string): Promise<Source | null> {
  return (await db.query<Source>(`select ${SOURCE} from sources where id = $1`, [id]))[0] ?? null;
}

export async function listSources({ db }: Context, userId: string): Promise<Source[]> {
  return db.query<Source>(`select ${SOURCE} from sources where user_id = $1 order by created_at`, [userId]);
}

const COLUMNS = {
  state: "state",
  secret: "secret",
  label: "label",
  accessToken: "access_token",
  accessExpiresAt: "access_expires_at",
  calendarId: "calendar_id",
  skipDuplicates: "skip_duplicates",
  fallbackReminder: "fallback_reminder",
  syncedChanges: "synced_changes",
  verifyAt: "verify_at",
  nextCheckAt: "next_check_at",
  fingerprint: "fingerprint",
  heldSince: "held_since",
  settled: "settled",
  hasTitles: "has_titles",
  failures: "failures",
  lastError: "last_error",
  problems: "problems",
  alertedAt: "alerted_at",
  subscriptionId: "subscription_id",
  subscriptionExpiresAt: "subscription_expires_at",
  progressDone: "progress_done",
  progressTotal: "progress_total",
  copied: "copied",
  duplicates: "duplicates",
  checkedAt: "checked_at",
  changedAt: "changed_at",
} as const satisfies Partial<Record<keyof Source, string>>;

export type SourcePatch = Partial<Pick<Source, keyof typeof COLUMNS>>;

export async function updateSource({ db }: Context, id: string, patch: SourcePatch): Promise<void> {
  const entries = Object.entries(patch) as [keyof typeof COLUMNS, unknown][];
  if (!entries.length) return;
  const assignments = entries.map(([key], index) => `${COLUMNS[key]} = $${index + 2}`).join(", ");
  await db.query(`update sources set ${assignments} where id = $1`, [id, ...entries.map(([, value]) => value)]);
}

export async function setGoogleState({ db }: Context, userId: string, state: User["googleState"]): Promise<void> {
  await db.query("update users set google_state = $2 where id = $1", [userId, state]);
}

/** Records that something changed in Outlook. Cheap, and safe to call for every notification. */
export async function markChanged({ db }: Context, sourceId: string): Promise<boolean> {
  const rows = await db.query("update sources set changes = changes + 1 where id = $1 and state = 'active' returning id", [sourceId]);
  return rows.length > 0;
}

/** Longer than a function may run, so a crashed sync frees its own lease. */
const LEASE_SECONDS = 360;

export async function acquireLease({ db, now }: Context, sourceId: string): Promise<string | null> {
  const lease = crypto.randomUUID();
  const at = new Date(now());
  const rows = await db.query(
    `update sources set lease_id = $2, lease_until = $3::timestamptz + make_interval(secs => $4)
     where id = $1 and (lease_until is null or lease_until < $3::timestamptz) returning id`,
    [sourceId, lease, at, LEASE_SECONDS],
  );
  return rows.length ? lease : null;
}

/** Answers whether another change arrived while the lease was held. */
export async function releaseLease({ db }: Context, sourceId: string, lease: string): Promise<boolean> {
  const rows = await db.query<{ behind: boolean }>(
    `update sources set lease_id = null, lease_until = null where id = $1 and lease_id = $2 returning changes > synced_changes as behind`,
    [sourceId, lease],
  );
  return rows[0]?.behind ?? false;
}

export async function listLinks({ db }: Context, sourceId: string): Promise<Link[]> {
  const rows = await db.query<{ id: string; series: string; hash: string; starts: Date; ends: Date }>(
    "select id, series, hash, starts_at as starts, ends_at as ends from links where source_id = $1",
    [sourceId],
  );
  return rows.map(({ id, series, hash, starts, ends }) => ({ id, group: series, hash, start: starts.getTime(), end: ends.getTime() }));
}

export async function saveLinks({ db }: Context, sourceId: string, links: Link[]): Promise<void> {
  if (!links.length) return;
  const rows = links.map(({ id, group, hash, start, end }) => ({ id, series: group, hash, starts_at: new Date(start), ends_at: new Date(end) }));
  await db.query(
    `insert into links (source_id, id, series, hash, starts_at, ends_at)
     select $1, r.id, r.series, r.hash, r.starts_at, r.ends_at
     from jsonb_to_recordset($2::jsonb) as r(id text, series text, hash text, starts_at timestamptz, ends_at timestamptz)
     on conflict (source_id, id) do update set series = excluded.series, hash = excluded.hash, starts_at = excluded.starts_at, ends_at = excluded.ends_at`,
    [sourceId, JSON.stringify(rows)],
  );
}

export async function deleteLinks({ db }: Context, sourceId: string, ids: string[]): Promise<void> {
  if (ids.length) await db.query("delete from links where source_id = $1 and id in (select jsonb_array_elements_text($2::jsonb))", [sourceId, JSON.stringify(ids)]);
}

export type ActivityKind = "first" | "added" | "moved" | "updated" | "refreshed" | "cancelled" | "declined" | "removed" | "duplicate" | "restored" | "held" | "disconnected" | "reconnected";

export interface ActivityEntry {
  kind: ActivityKind;
  title: string | null;
  count: number;
  startsAt: number | null;
  movedFrom: number | null;
  allDay: boolean;
}

export async function addActivity({ db, vault, now }: Context, sourceId: string, entries: ActivityEntry[]): Promise<void> {
  if (!entries.length) return;
  const at = new Date(now());
  const rows = entries.map((entry) => ({
    kind: entry.kind,
    title: entry.title === null ? null : vault.seal(entry.title, `activity:${sourceId}`),
    count: entry.count,
    starts_at: entry.startsAt === null ? null : new Date(entry.startsAt),
    moved_from: entry.movedFrom === null ? null : new Date(entry.movedFrom),
    all_day: entry.allDay,
  }));
  await db.query(
    `insert into activity (source_id, kind, title, count, starts_at, moved_from, all_day, created_at)
     select $1, r.kind, r.title, r.count, r.starts_at, r.moved_from, r.all_day, $3
     from jsonb_to_recordset($2::jsonb) as r(kind text, title text, count int, starts_at timestamptz, moved_from timestamptz, all_day boolean)`,
    [sourceId, JSON.stringify(rows), at],
  );
}

export interface Activity extends ActivityEntry {
  id: number;
  sourceId: string;
  at: number;
}

export async function listActivity({ db, vault }: Context, userId: string, limit = 40): Promise<Activity[]> {
  interface Row {
    id: number;
    sourceId: string;
    kind: ActivityKind;
    title: string | null;
    count: number;
    startsAt: Date | null;
    movedFrom: Date | null;
    allDay: boolean;
    at: Date;
  }
  const rows = await db.query<Row>(
    `select a.id::int as id, a.source_id as "sourceId", a.kind, a.title, a.count, a.starts_at as "startsAt", a.moved_from as "movedFrom", a.all_day as "allDay", a.created_at as at
     from activity a join sources s on s.id = a.source_id where s.user_id = $1 order by a.id desc limit $2`,
    [userId, limit],
  );
  return rows.map(({ title, startsAt, movedFrom, at, ...row }) => ({
    ...row,
    title: title === null ? null : vault.open(title, `activity:${row.sourceId}`),
    startsAt: startsAt?.getTime() ?? null,
    movedFrom: movedFrom?.getTime() ?? null,
    at: at.getTime(),
  }));
}
