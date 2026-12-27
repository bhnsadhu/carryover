import { after, before } from "node:test";
import { readGraphEvent, type GraphEvent } from "../../src/engine/graph.ts";
import { DAY } from "../../src/engine/time.ts";
import { type Config, standInEndpoints } from "../../src/server/config.ts";
import { type Context, createContext } from "../../src/server/context.ts";
import { type Db, connectLocal } from "../../src/server/db.ts";
import { migrate } from "../../src/server/migrate.ts";
import { connectLink, connectMicrosoft, signIn } from "../../src/server/accounts.ts";
import { type User, getUser } from "../../src/server/store.ts";
import { challengeFor } from "../../src/server/oauth.ts";
import { StandIns } from "../../stand-ins/server.ts";

process.env.WAIT_FACTOR = "0.002";

/** Failure tests make the server log errors on purpose. */
export function silenceExpectedErrors(): void {
  const original = console.error;
  before(() => void (console.error = () => {}));
  after(() => void (console.error = original));
}

export interface World {
  outside: StandIns;
  db: Db;
  ctx: Context;
  user: User;
  /** Moves the clock forward. */
  later: (ms: number) => void;
  close: () => Promise<void>;
}

let shared: Promise<Db> | null = null;

async function freshDatabase(): Promise<Db> {
  shared ??= (async () => {
    const db = await connectLocal();
    await migrate(db);
    return db;
  })();
  const db = await shared;
  // Everything hangs off users, so this empties every table.
  await db.query("truncate users cascade");
  return db;
}

export async function createWorld({ appUrl = "http://localhost:3000" } = {}): Promise<World> {
  const outside = new StandIns();
  const [origin, db] = await Promise.all([outside.start(), freshDatabase()]);
  let clock = Date.now();
  outside.now = () => clock;
  const config: Config = {
    appUrl,
    secret: "test-secret-test-secret-test-secret-test",
    google: { id: "google-client", secret: "google-secret" },
    microsoft: { id: "microsoft-client", secret: "microsoft-secret" },
    endpoints: standInEndpoints(origin),
    extraLinkHosts: [new URL(origin).host],
    maxAccounts: 3,
  };
  const ctx = createContext(db, config, () => clock);
  const user = await signInWithGoogle(ctx, outside);
  return {
    outside,
    db,
    ctx,
    user,
    later: (ms) => void (clock += ms),
    close: () => outside.stop(),
  };
}

const request = { state: "state", nonce: "nonce", verifier: "verifier" };

export async function signInWithGoogle(ctx: Context, outside: StandIns, person?: Parameters<StandIns["issueCode"]>[2], scope?: string): Promise<User> {
  const code = outside.issueCode("google", { nonce: request.nonce, challenge: challengeFor(request.verifier), clientId: "google-client" }, person, scope);
  const id = await signIn(ctx, await ctx.google.exchange(code, request, ctx.now()), "America/Chicago");
  return (await getUser(ctx, id!))!;
}

export async function connect(world: World, kind: "microsoft" | "link"): Promise<string> {
  const { ctx, outside, user } = world;
  if (kind === "link") return (await connectLink(ctx, user, outside.link)).sourceId;
  const code = outside.issueCode("microsoft", { nonce: request.nonce, challenge: challengeFor(request.verifier), clientId: "microsoft-client" });
  return connectMicrosoft(ctx, user, await ctx.microsoft!.exchange(code, request, ctx.now()));
}

/** Puts an event in the stand-in Outlook, `days` from now. */
export function invite(world: World, id: string, days: number, over: Partial<GraphEvent> = {}): GraphEvent {
  const start = new Date(Math.floor(world.ctx.now() / DAY) * DAY + days * DAY + 15 * 3_600_000).toISOString();
  const end = new Date(Date.parse(start) + 3_600_000).toISOString();
  const event: GraphEvent = {
    id,
    type: "singleInstance",
    subject: `Meeting ${id}`,
    start: { dateTime: start.slice(0, 19), timeZone: "UTC" },
    end: { dateTime: end.slice(0, 19), timeZone: "UTC" },
    isAllDay: false,
    isCancelled: false,
    showAs: "busy",
    responseStatus: { response: "accepted" },
    attendees: [],
    isReminderOn: true,
    reminderMinutesBeforeStart: 15,
    ...over,
  };
  world.outside.outlook.set(id, event);
  return event;
}

/** What Google should show, worked out straight from Outlook instead of from the planner. */
export function expected(world: World): string[] {
  const now = world.ctx.now();
  return [...world.outside.outlook.values()]
    .map(readGraphEvent)
    .flatMap((event) => ("reason" in event || event.status !== "live" || event.when.allDay || Date.parse(event.when.end) <= now ? [] : [`${event.when.start} ${event.title}`]))
    .sort();
}

export function actual(world: World): string[] {
  const now = world.ctx.now();
  return world.outside
    .copies()
    .filter(({ end }) => Date.parse(end.dateTime!) > now)
    .map(({ start, summary }) => `${new Date(start.dateTime!).toISOString()} ${summary}`)
    .sort();
}
