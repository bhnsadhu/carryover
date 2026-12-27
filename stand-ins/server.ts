import { createHash, randomUUID } from "node:crypto";
import { type IncomingMessage, type Server, type ServerResponse, createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { GraphEvent } from "../src/engine/graph.ts";
import { DAY } from "../src/engine/time.ts";
import { CALENDAR_SCOPE } from "../src/server/google.ts";
import { panel } from "./panel.ts";

/**
 * Local stand-ins for Google, Microsoft and Outlook. They follow the real services' rules
 * closely enough to catch mistakes (taken ids, deleted events, expired tokens, paging) and
 * can be told to fail, which the real ones won't do on request.
 */

export interface StoredEvent {
  id: string;
  status: string;
  summary?: string;
  location?: string;
  description?: string;
  start: { dateTime?: string | null; date?: string | null };
  end: { dateTime?: string | null; date?: string | null };
  extendedProperties?: { private?: Record<string, string> };
  [field: string]: unknown;
}

interface Fault {
  match: RegExp;
  status: number;
  body: unknown;
  times: number;
  /** Carry out the request, then fail anyway: the reply was lost on the way back. */
  afterwards: boolean;
}

interface Reply {
  status: number;
  body?: unknown;
  headers?: Record<string, string>;
}

interface Code {
  nonce: string;
  challenge: string;
  clientId: string;
  person: Person;
  scope: string;
}

interface Person {
  sub: string;
  email: string;
  hd?: string;
}

const GOOGLE: Person = { sub: "google-1", email: "sam@example.com", hd: "example.com" };
const SCHOOL: Person = { sub: "ms-1", email: "sam@school.example" };

const json = (status: number, body?: unknown): Reply => ({ status, body });
/** How Outlook says no to a calendar link: never with the status itself, always by way of this page. */
const outlookError = (status: number): Reply => ({ status: 302, headers: { location: `/owa/auth/errorFE.aspx?httpCode=${status}` } });
const googleError = (status: number, reason: string) => json(status, { error: { code: status, message: reason, errors: [{ reason }] } });

export class StandIns {
  /** What is in Outlook. Repeating events are stored date by date, the way calendarView returns them. */
  readonly outlook = new Map<string, GraphEvent>();
  readonly calendars = new Map<string, { summary: string; events: Map<string, StoredEvent> }>();
  readonly subscriptions = new Map<string, { url: string; clientState: string; expiresAt: string }>();
  readonly requests: { method: string; path: string }[] = [];
  /** Failures it was told to have, and new events it turned away because it had them already. */
  readonly tally = { failures: 0, repeats: 0 };
  /** Replaces the published calendar with this exact text. */
  feed: string | null = null;
  published = true;
  /** Off when the calendar is published for free and busy times only. */
  showsTitles = true;
  /** A published calendar leaves out whatever is further away than this. */
  reach = 183 * DAY;
  now: () => number = Date.now;
  pageSize = 250;
  origin = "";
  /** Where Carryover itself runs, for the link on the control panel. */
  appUrl = "";

  readonly #codes = new Map<string, Code>();
  readonly #access = new Map<string, "google" | "microsoft">();
  readonly #refresh = new Map<string, "google" | "microsoft">();
  readonly #faults: Fault[] = [];
  #server: Server | null = null;

  async start(port = 0): Promise<string> {
    this.#server = createServer((request, response) => void this.#answer(request, response));
    await new Promise<void>((resolve) => this.#server!.listen(port, "127.0.0.1", resolve));
    this.origin = `http://localhost:${(this.#server.address() as AddressInfo).port}`;
    return this.origin;
  }

  async stop(): Promise<void> {
    this.#server?.closeAllConnections();
    await new Promise((resolve) => (this.#server ? this.#server.close(resolve) : resolve(null)));
  }

  get link(): string {
    return `${this.origin}/owa/calendar/abc@school.example/xyz/calendar.ics`;
  }

  /** Everything visible across all calendars, soonest first. */
  copies(): StoredEvent[] {
    const all = [...this.calendars.values()].flatMap(({ events }) => [...events.values()]);
    return all.filter(({ status }) => status !== "cancelled").sort((a, b) => moment(a.start) - moment(b.start));
  }

  fail(match: RegExp, status: number, body: unknown = {}, { times = 1, afterwards = false } = {}): void {
    this.#faults.push({ match, status, body, times, afterwards });
  }

  recover(): void {
    this.#faults.length = 0;
  }

  /** Signs someone in without a browser and returns the one-time code. */
  issueCode(provider: "google" | "microsoft", request: Pick<Code, "nonce" | "challenge" | "clientId">, person = provider === "google" ? GOOGLE : SCHOOL, scope?: string): string {
    const code = randomUUID();
    this.#codes.set(code, { ...request, person, scope: scope ?? (provider === "google" ? `openid email ${CALENDAR_SCOPE}` : "openid email profile Calendars.Read") });
    return code;
  }

  /** Ends access the way changing a password or removing the app does. */
  revoke(provider: "google" | "microsoft"): void {
    for (const tokens of [this.#access, this.#refresh]) for (const [token, owner] of tokens) if (owner === provider) tokens.delete(token);
  }

  expireAccess(): void {
    this.#access.clear();
  }

  countWrites(): number {
    return this.requests.filter(({ method, path }) => path.includes("/google/calendar") && method !== "GET").length;
  }

  /** Tells Carryover something changed, as Microsoft would. */
  async notify(message: Record<string, unknown> = { changeType: "updated" }): Promise<number[]> {
    const sends = [...this.subscriptions.values()].map(({ url, clientState }) =>
      fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ value: [{ clientState, ...message }] }) }).then(({ status }) => status),
    );
    return Promise.all(sends);
  }

  async #answer(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = new URL(request.url ?? "/", this.origin);
    const path = url.pathname;
    this.requests.push({ method: request.method ?? "GET", path });
    let raw = "";
    for await (const chunk of request) raw += chunk;

    const line = `${request.method} ${path}`;
    const fault = this.#faults.find(({ match }) => match.test(line));
    if (fault) this.tally.failures++;
    if (fault && --fault.times <= 0) this.#faults.splice(this.#faults.indexOf(fault), 1);

    let reply: Reply;
    if (fault && !fault.afterwards) reply = path.startsWith("/owa/") ? outlookError(fault.status) : json(fault.status, fault.body);
    else {
      reply = await this.#route(request, url, raw).catch((error): Reply => json(500, { error: { message: String(error) } }));
      if (fault) reply = json(fault.status, fault.body);
    }
    const isText = typeof reply.body === "string";
    response.writeHead(reply.status, { "content-type": isText ? "text/html; charset=utf-8" : "application/json", ...reply.headers });
    response.end(reply.body === undefined ? undefined : isText ? (reply.body as string) : JSON.stringify(reply.body));
  }

  async #route(request: IncomingMessage, url: URL, raw: string): Promise<Reply> {
    const { pathname: path, searchParams: query } = url;
    const method = request.method ?? "GET";
    const controls = await panel(this, method, path, new URLSearchParams(raw));
    if (controls) return controls;
    if (path.startsWith("/owa/calendar/")) return this.#publishedCalendar();
    if (path.startsWith("/owa/auth/")) return { status: 417 };
    if (path === "/google/auth" || path === "/microsoft/authorize") return this.#consentPage(path.startsWith("/google") ? "google" : "microsoft", query);
    if (path === "/google/token" || path === "/microsoft/token") return this.#token(path.startsWith("/google") ? "google" : "microsoft", new URLSearchParams(raw));
    if (path === "/google/revoke") {
      this.revoke("google");
      return json(200, {});
    }

    const provider = path.startsWith("/google/") ? "google" : "microsoft";
    const token = request.headers.authorization?.replace("Bearer ", "") ?? "";
    if (this.#access.get(token) !== provider) return provider === "google" ? googleError(401, "authError") : json(401, { error: { code: "InvalidAuthenticationToken", message: "Expired" } });
    const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    if (provider === "google") return this.#google(method, path.replace("/google/calendar/v3", ""), query, body);
    return this.#graph(method, path.replace("/graph/v1.0", ""), url, body);
  }

  #token(provider: "google" | "microsoft", form: URLSearchParams): Reply {
    if (form.get("grant_type") === "refresh_token") {
      const refreshToken = form.get("refresh_token") ?? "";
      if (this.#refresh.get(refreshToken) !== provider) return json(400, { error: "invalid_grant", error_description: "The grant has ended." });
      return json(200, this.#issue(provider, provider === "microsoft"));
    }
    const code = this.#codes.get(form.get("code") ?? "");
    this.#codes.delete(form.get("code") ?? "");
    const challenge = createHash("sha256").update(form.get("code_verifier") ?? "").digest("base64url");
    if (!code || code.challenge !== challenge) return json(400, { error: "invalid_grant", error_description: "Bad code or verifier." });
    const tenant = "11111111-2222-3333-4444-555555555555";
    const claims = {
      ...(provider === "google" ? { iss: "https://accounts.google.com", hd: code.person.hd } : { iss: `https://login.microsoftonline.com/${tenant}/v2.0`, tid: tenant, oid: code.person.sub }),
      aud: code.clientId,
      nonce: code.nonce,
      sub: code.person.sub,
      email: code.person.email,
      exp: Math.floor(Date.now() / 1000) + 3600 * 24 * 3650,
    };
    const idToken = ["e30", Buffer.from(JSON.stringify(claims)).toString("base64url"), "stand-in"].join(".");
    return json(200, { ...this.#issue(provider, true), scope: code.scope, id_token: idToken });
  }

  #issue(provider: "google" | "microsoft", withRefresh: boolean) {
    const [access, refresh] = [`${provider}-access-${randomUUID()}`, `${provider}-refresh-${randomUUID()}`];
    this.#access.set(access, provider);
    if (withRefresh) this.#refresh.set(refresh, provider);
    return { access_token: access, expires_in: 3600, token_type: "Bearer", ...(withRefresh ? { refresh_token: refresh } : {}) };
  }

  #google(method: string, path: string, query: URLSearchParams, body: Record<string, unknown>): Reply {
    if (path === "/calendars" && method === "POST") {
      const id = `${randomUUID()}@group.calendar.google.com`;
      this.calendars.set(id, { summary: String(body.summary), events: new Map() });
      return json(200, { id, summary: body.summary });
    }
    const [, , calendarId = "", kind, eventId] = path.split("/").map(decodeURIComponent);
    const calendar = this.calendars.get(calendarId);
    if (!calendar) return googleError(404, "notFound");
    if (!kind && method === "DELETE") {
      this.calendars.delete(calendarId);
      return json(204);
    }
    const { events } = calendar;
    if (!eventId && method === "GET") return this.#listCopies([...events.values()], query);
    if (!eventId && method === "POST") {
      const problem = refuse(body);
      if (problem) return googleError(400, problem);
      const id = String(body.id);
      // Google keeps the id of a deleted event, so it counts as taken.
      const earlier = events.get(id);
      if (earlier && earlier.status !== "cancelled") this.tally.repeats++;
      if (earlier) return googleError(409, "duplicate");
      events.set(id, body as StoredEvent);
      return json(200, body);
    }
    const event = events.get(eventId ?? "");
    if (!event) return googleError(404, "notFound");
    if (method === "GET") return json(200, event);
    if (method === "DELETE") {
      if (event.status === "cancelled") return googleError(410, "deleted");
      event.status = "cancelled";
      return json(204);
    }
    const next = (method === "PATCH" ? merge(event, body) : { ...body, id: event.id }) as StoredEvent;
    const problem = refuse(next);
    if (problem) return googleError(400, problem);
    events.set(event.id, next);
    return json(200, next);
  }

  #listCopies(events: StoredEvent[], query: URLSearchParams): Reply {
    const [key = "", value] = (query.get("privateExtendedProperty") ?? "").split("=");
    const from = Date.parse(query.get("timeMin") ?? "1970-01-01");
    const matching = events.filter((event) => event.status !== "cancelled" && event.extendedProperties?.private?.[key] === value && moment(event.end) > from);
    const start = Number(query.get("pageToken") ?? 0);
    const items = matching.slice(start, start + this.pageSize);
    return json(200, { items, ...(start + this.pageSize < matching.length ? { nextPageToken: String(start + this.pageSize) } : {}) });
  }

  async #graph(method: string, path: string, url: URL, body: Record<string, unknown>): Promise<Reply> {
    if (path === "/me/calendarView") {
      const [from, to] = [Date.parse(url.searchParams.get("startDateTime")!), Date.parse(url.searchParams.get("endDateTime")!)];
      const inWindow = [...this.outlook.values()].filter((event) => instant(event.start.dateTime) < to && instant(event.end.dateTime) > from);
      const start = Number(url.searchParams.get("$skip") ?? 0);
      const next = new URL(url);
      next.searchParams.set("$skip", String(start + this.pageSize));
      const value = inWindow.slice(start, start + this.pageSize).map((event) => ({ ...event, subject: shownTitle(event) }));
      return json(200, { value, ...(start + this.pageSize < inWindow.length ? { "@odata.nextLink": next.toString() } : {}) });
    }
    if (path === "/subscriptions" && method === "POST") {
      const target = new URL(String(body.notificationUrl));
      target.searchParams.set("validationToken", "check me: 100%");
      const echo = await fetch(target, { method: "POST" }).then((reply) => (reply.ok ? reply.text() : null), () => null);
      if (echo !== "check me: 100%") return json(400, { error: { code: "ValidationError", message: "Subscription validation request failed." } });
      const id = randomUUID();
      this.subscriptions.set(id, { url: String(body.notificationUrl), clientState: String(body.clientState), expiresAt: String(body.expirationDateTime) });
      return json(201, { id });
    }
    const id = path.match(/^\/subscriptions\/(.+)$/)?.[1];
    const subscription = id ? this.subscriptions.get(id) : undefined;
    if (!id || !subscription) return json(404, { error: { code: "ResourceNotFound", message: "Not found" } });
    if (method === "DELETE") this.subscriptions.delete(id);
    else subscription.expiresAt = String(body.expirationDateTime);
    return json(method === "DELETE" ? 204 : 200, method === "DELETE" ? undefined : { id });
  }

  #publishedCalendar(): Reply {
    if (!this.published) return outlookError(404);
    const near = [...this.outlook.values()].filter(({ start }) => instant(start.dateTime) < this.now() + this.reach);
    return { status: 200, body: this.feed ?? toFeed(near, this.showsTitles), headers: { "content-type": "text/calendar" } };
  }

  #consentPage(provider: "google" | "microsoft", query: URLSearchParams): Reply {
    const redirect = (params: Record<string, string>) => {
      const url = new URL(query.get("redirect_uri")!);
      for (const [key, value] of Object.entries({ state: query.get("state") ?? "", ...params })) url.searchParams.set(key, value);
      return url.toString().replaceAll("&", "&amp;");
    };
    const request = { nonce: query.get("nonce") ?? "", challenge: query.get("code_challenge") ?? "", clientId: query.get("client_id") ?? "" };
    const allow = redirect({ code: this.issueCode(provider, request) });
    const choices =
      provider === "google"
        ? [["Allow", allow], ["Allow, but leave the calendar box unchecked", redirect({ code: this.issueCode("google", request, GOOGLE, "openid email") })], ["Cancel", redirect({ error: "access_denied" })]]
        : [["Accept", allow], ["My organization needs to approve this app", redirect({ error: "access_denied", error_description: "AADSTS90094: The grant requires admin permission." })], ["Cancel", redirect({ error: "access_denied", error_subcode: "cancel" })]];
    const name = provider === "google" ? "Google" : "Microsoft";
    return json(200, `<!doctype html><title>Stand-in ${name}</title><body style="font:16px system-ui;max-width:32rem;margin:15vh auto;padding:0 1rem"><h1>Stand-in ${name} sign-in</h1><p>This is a local copy for testing. No real account is involved.</p><ul>${choices.map(([label, href]) => `<li style="margin:.75rem 0"><a href="${href}">${label}</a></li>`).join("")}</ul>`);
  }
}

/** Outlook's own events are stored in UTC, without saying so. */
const instant = (dateTime: string) => Date.parse(`${dateTime.slice(0, 19)}Z`);
const moment = (time: StoredEvent["start"]) => Date.parse(time.date ? `${time.date}T00:00:00Z` : (time.dateTime ?? ""));

/** The checks Google makes that a mapping mistake would trip over. */
function refuse(event: Record<string, unknown>): string | null {
  const { id, start, end, attendees, reminders } = event as StoredEvent & { attendees?: unknown; reminders?: { overrides?: { minutes: number }[] } };
  if (!/^[a-v0-9]{5,1024}$/.test(String(id))) return "invalidId";
  if (attendees) throw new Error("Carryover must never add guests: Google would email them");
  if (!start || !end || Boolean(start.date) === Boolean(start.dateTime) || Boolean(start.date) !== Boolean(end.date)) return "invalidTime";
  if (!(moment(end) > moment(start))) return "timeRangeEmpty";
  if (String(event.description ?? "").length > 8192) return "descriptionTooLong";
  if (reminders?.overrides?.some(({ minutes }) => !(minutes >= 0 && minutes <= 40320))) return "invalidReminder";
  return null;
}

function merge(target: Record<string, unknown>, patch: Record<string, unknown>): Record<string, unknown> {
  const result = { ...target };
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete result[key];
    else if (typeof value === "object" && !Array.isArray(value)) result[key] = merge((result[key] as Record<string, unknown>) ?? {}, value as Record<string, unknown>);
    else result[key] = value;
  }
  return result;
}

/** Outlook renames a meeting when it is called off, on both routes. */
const shownTitle = (event: GraphEvent) => `${event.isCancelled ? "Canceled: " : ""}${event.subject ?? ""}`;

const schoolClock = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Chicago", dateStyle: "short", timeStyle: "medium" });

/**
 * Writes events the way Exchange publishes them, with a new timestamp on every download. Times are in
 * the school's zone under its Windows name, and like some of the real files this one never says what
 * that name means.
 */
function toFeed(events: GraphEvent[], showsTitles: boolean): string {
  const compact = (dateTime: string) => dateTime.slice(0, 19).replace(/[-:]/g, "").replace(" ", "T");
  const local = (at: number) => `;TZID=Central Standard Time:${compact(schoolClock.format(at))}`;
  const day = (dateTime: string) => `;VALUE=DATE:${compact(dateTime).slice(0, 8)}`;
  const escape = (text: string) => text.replace(/([\\;,])/g, "\\$1").replace(/\n/g, "\\n");
  const blocks = events.map((event) => {
    const status = event.isCancelled ? "free" : (event.showAs ?? "busy");
    const busyWord = { free: "Free", tentative: "Tentative", oof: "Away" }[status] ?? "Busy";
    return [
      "BEGIN:VEVENT",
      ...(showsTitles && event.body?.content ? [`DESCRIPTION:${escape(event.body.content)}`] : []),
      `UID:${event.seriesMasterId ?? event.id}`,
      ...(event.originalStart ? [`RECURRENCE-ID${local(Date.parse(event.originalStart))}`] : []),
      `SUMMARY:${escape(showsTitles ? shownTitle(event) : busyWord)}`,
      `DTSTART${event.isAllDay ? day(event.start.dateTime) : local(instant(event.start.dateTime))}`,
      `DTEND${event.isAllDay ? day(event.end.dateTime) : local(instant(event.end.dateTime))}`,
      "CLASS:PUBLIC",
      `DTSTAMP:${compact(new Date().toISOString())}Z`,
      `TRANSP:${status === "free" ? "TRANSPARENT" : "OPAQUE"}`,
      "STATUS:CONFIRMED",
      `LOCATION:${escape((showsTitles && event.location?.displayName) || "")}`,
      `X-MICROSOFT-CDO-BUSYSTATUS:${status.toUpperCase()}`,
      `X-MICROSOFT-CDO-ALLDAYEVENT:${event.isAllDay ? "TRUE" : "FALSE"}`,
      "END:VEVENT",
    ];
  });
  return ["BEGIN:VCALENDAR", "METHOD:PUBLISH", "PRODID:Microsoft Exchange Server 2010", "VERSION:2.0", "X-WR-CALNAME:Calendar", ...blocks.flat(), "END:VCALENDAR", ""].join("\r\n");
}
