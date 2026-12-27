import type { Context } from "../server/context.ts";
import { randomToken, sameText } from "../server/crypto.ts";
import type { AuthRequest } from "../server/oauth.ts";
import { readCookie, writeCookie } from "./session.ts";
import type { NoticeCode } from "./notices.ts";

/** What has to survive the trip to Google or Microsoft and back. */
export interface Handshake extends AuthRequest {
  provider: "google" | "microsoft";
  /** Who started connecting Outlook, so the answer can't be handed to someone else's account. */
  userId: string | null;
  timeZone: string | null;
  askAgain: boolean;
  startedAt: number;
}

const COOKIE = "carryover-handshake";
const LIFETIME = 10 * 60;

export async function beginHandshake(ctx: Context, details: Pick<Handshake, "provider"> & Partial<Handshake>): Promise<Handshake> {
  const handshake: Handshake = {
    userId: null,
    timeZone: null,
    askAgain: false,
    ...details,
    state: randomToken(),
    nonce: randomToken(),
    verifier: randomToken(),
    startedAt: ctx.now(),
  };
  await writeCookie(COOKIE, ctx.vault.seal(JSON.stringify(handshake), "handshake"), LIFETIME);
  return handshake;
}

/** Works once. Null when the answer doesn't belong to a sign-in this browser started. */
export async function finishHandshake(ctx: Context, provider: Handshake["provider"], state: string | null): Promise<Handshake | null> {
  const sealed = await readCookie(COOKIE);
  await writeCookie(COOKIE, "", 0);
  if (!sealed || !state) return null;
  try {
    const handshake = JSON.parse(ctx.vault.open(sealed, "handshake")) as Handshake;
    const isFresh = ctx.now() - handshake.startedAt < LIFETIME * 1000;
    return isFresh && handshake.provider === provider && sameText(handshake.state, state) ? handshake : null;
  } catch {
    return null;
  }
}

/** Sent as written, so a relative path lands on whatever address the visitor is using. Never kept, since it is part of one sign-in. */
export function goTo(location: string): Response {
  return new Response(null, { status: 303, headers: { location, "cache-control": "no-store" } });
}

export const goToNotice = (code: NoticeCode) => goTo(`/app?notice=${code}`);
