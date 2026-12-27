import { UserError } from "./errors.ts";
import { HttpError } from "./http.ts";

/** Only Microsoft's own servers, so a pasted link can't point Carryover at anything else. */
const OUTLOOK_HOSTS = new Set(["outlook.office365.com", "outlook.office.com", "outlook.live.com", "outlook.cloud.microsoft", "outlook.office365.us"]);

/**
 * Shaped like a browser's on purpose. For some weeks in September 2025, published calendars only
 * opened for clients that looked like one: https://learn.microsoft.com/en-us/answers/a/12248223
 */
const USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 CalendarSync/1.0";

const MAX_BYTES = 12_000_000;
const MAX_REDIRECTS = 5;

/** The link answered, but not with a calendar. Usually it was unpublished or replaced. */
export class LinkBroken extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LinkBroken";
  }
}

/** Accepts what people really paste: webcal links, the HTML twin, stray quotes and spaces. */
export function cleanLink(input: string, extraHosts: string[] = []): string {
  const text = input.trim().replace(/^[<"'\s]+|[>"'\s]+$/g, "").replace(/^webcals?:\/\//i, "https://");
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new UserError("not_a_link", "That doesn’t look like a link. Copy the ICS link from Outlook and paste it here.");
  }
  if (url.protocol === "http:" && OUTLOOK_HOSTS.has(url.hostname)) url.protocol = "https:";
  if (!isAllowed(url, extraHosts)) {
    throw new UserError("not_outlook", "That link isn’t from Outlook. It should start with https://outlook.office365.com or https://outlook.live.com.");
  }
  url.pathname = url.pathname.replace(/\.html$/i, ".ics");
  if (!/\.ics$/i.test(url.pathname)) {
    throw new UserError("not_ics", "That’s an Outlook page, not a published calendar. Look for the ICS link under Publish a calendar.");
  }
  url.hash = "";
  return url.toString();
}

function isAllowed(url: URL, extraHosts: string[]): boolean {
  if (extraHosts.includes(url.host)) return true;
  return url.protocol === "https:" && url.port === "" && !url.username && !url.password && OUTLOOK_HOSTS.has(url.hostname);
}

export async function fetchLink(link: string, extraHosts: string[] = []): Promise<string> {
  let url = new URL(link);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (!isAllowed(url, extraHosts)) throw new LinkBroken("The link now leads somewhere outside Outlook");
    let response: Response;
    try {
      response = await fetch(url, {
        redirect: "manual",
        cache: "no-store",
        signal: AbortSignal.timeout(40_000),
        headers: { accept: "text/calendar, */*;q=0.1", "user-agent": USER_AGENT },
      });
    } catch (error) {
      throw new HttpError(0, "network", error instanceof Error ? error.message : String(error));
    }
    const location = response.headers.get("location");
    if (response.status >= 300 && response.status < 400 && location) {
      await response.body?.cancel();
      url = new URL(location, url);
      // Outlook sends every kind of trouble to one error page and puts the real status in its address.
      const status = Number(url.searchParams.get("httpCode"));
      if (status) throw refusal(status);
      continue;
    }
    if (!response.ok) throw refusal(response.status);
    const text = await readLimited(response);
    if (!/^\s*\uFEFF?\s*BEGIN:VCALENDAR/i.test(text)) throw new LinkBroken("The link opens a web page instead of a calendar");
    return text;
  }
  throw new LinkBroken("The link redirects in circles");
}

/** An outage passes. A link that was unpublished or replaced doesn't. */
function refusal(status: number): Error {
  const isOutage = status === 408 || status === 429 || status >= 500;
  return isOutage ? new HttpError(status, "outlook", `Outlook answered ${status}`) : new LinkBroken("Outlook says this link no longer exists");
}

async function readLimited(response: Response): Promise<string> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    size += chunk.byteLength;
    if (size > MAX_BYTES) throw new LinkBroken("This calendar is too large to read");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** Outlook stamps every download with the current time. Without those lines, unchanged means equal. */
export function stableText(ics: string): string {
  return ics.replace(/^(DTSTAMP|LAST-MODIFIED|CREATED)[:;].*\r?\n/gim, "");
}

export function calendarName(ics: string): string | null {
  return ics.match(/^X-WR-CALNAME(?:;[^:]*)?:(.+)$/im)?.[1]?.trim() || null;
}
