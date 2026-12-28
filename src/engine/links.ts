/** The pages that open a meeting. A help page or a dial-in list on the same site is no use as a join link. */
const MEETING = new RegExp(
  `^https://(?:${[
    String.raw`teams\.(?:microsoft|live)\.com/(?:l/meetup-join|meet)/`,
    String.raw`meet\.google\.com/(?:lookup/|[a-z]{3}-[a-z]{4}-[a-z]{3}(?![\w-]))`,
    String.raw`(?:[\w-]+\.)*zoom\.us/(?:j|s|w|wc|my|meeting|webinar)/`,
    String.raw`(?:[\w-]+\.)*webex\.com/(?:meet/|join/|wbxmjs/|[\w.-]+/[jem]\.php)`,
  ].join("|")})`,
  "i",
);

/** A full stop or a bracket right after a link belongs to the sentence around it. */
const LINK = /https:\/\/[^\s<>"']*[^\s<>"'.,;:!?)\]]/gi;

/**
 * Schools and companies like to run mail through a filter that puts its own address in front of
 * every link. Each kind hides the real one differently.
 */
const FILTERS: [pattern: RegExp, open: (...parts: string[]) => string][] = [
  // https://urldefense.com/v3/__https://zoom.us/j/123?tk=a*2Fb__;JQ!!…
  [/^https:\/\/urldefense\.(?:com|us|proofpoint\.com)\/v3\/__(.+?)__;([\w-]*)!/i, fillIn],
  // https://urldefense.proofpoint.com/v2/url?u=https-3A__zoom.us_j_123&d=…
  [/^https:\/\/urldefense\.proofpoint\.com\/v2\/url\?u=([^&]+)/i, (masked) => decodeURIComponent(masked!.replaceAll("-", "%").replaceAll("_", "/"))],
  // Microsoft Safe Links, Barracuda and Cisco, and the page Google sends its own invites' links through:
  // https://nam02.safelinks.protection.outlook.com/?url=https%3A%2F%2Fzoom.us%2Fj%2F123&data=…
  [
    /^https:\/\/(?:[\w.-]+\.safelinks\.protection\.outlook\.com|linkprotect\.cudasvc\.com|secure-web\.cisco\.com|www\.google\.com\/url)\b.*?(https(?::|%3a)(?:\/|%2f){2}[^&]+)/i,
    (address) => decodeURIComponent(address!),
  ],
];

const RUN_LENGTHS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/** Proofpoint swaps unusual characters for a star and lists them at the end. Two stars and a letter stand for several in a row. */
function fillIn(masked: string, list: string): string {
  const kept = atob(list.replaceAll("-", "+").replaceAll("_", "/"));
  let next = 0;
  return masked.replace(/\*(?:\*(.))?/g, (_, run?: string) => kept.slice(next, (next += run ? RUN_LENGTHS.indexOf(run) + 2 : 1)));
}

/** A filter can sit in front of another one, so this keeps going for a few layers. */
function meetingBehind(link: string): string | null {
  let address = link;
  for (let layer = 0; layer < 4; layer++) {
    if (MEETING.test(address)) return address;
    const filter = FILTERS.find(([pattern]) => pattern.test(address));
    if (!filter) return null;
    try {
      address = new URL(filter[1](...address.match(filter[0])!.slice(1))).href;
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Shows the address of the meeting wherever a filter covers it up, so that calendar apps recognise
 * it and offer to join. Any other link keeps its filter, which is there for a reason.
 */
export const showMeetingLinks = (text: string): string => text.replace(LINK, (link) => meetingBehind(link) ?? link);

/** The first meeting a text links to. */
export function meetingLink(text: string | null): string | null {
  const links = text?.match(LINK)?.filter((link) => MEETING.test(link)) ?? [];
  const first = links[0];
  if (!first) return null;
  // Google opens an invite with everything run together, like "?pwd=abcMeeting ID". The same link further down shows where it really ends.
  return links.find((link) => first.startsWith(link) && /^[a-z]+$/i.test(first.slice(link.length))) ?? first;
}
