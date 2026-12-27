import { cookies } from "next/headers";
import { cache } from "react";
import { endSession, sessionUser, startSession } from "../server/accounts.ts";
import type { Context } from "../server/context.ts";
import type { User } from "../server/store.ts";
import { getContext, isReady } from "./context.ts";

const isSecure = () => (process.env.APP_URL ?? "").startsWith("https://");

/** Browsers only accept a `__Host-` cookie from this exact site over HTTPS, so no other subdomain can plant one. */
const cookieName = (name: string) => (isSecure() ? `__Host-${name}` : name);

export async function readCookie(name: string): Promise<string | undefined> {
  return (await cookies()).get(cookieName(name))?.value;
}

export async function writeCookie(name: string, value: string, seconds: number): Promise<void> {
  (await cookies()).set(cookieName(name), value, { httpOnly: true, secure: isSecure(), sameSite: "lax", path: "/", maxAge: seconds });
}

const SESSION = "carryover";

export const currentUser = cache(async (): Promise<User | null> => {
  if (!isReady()) return null;
  const token = await readCookie(SESSION);
  return token ? sessionUser(await getContext(), token) : null;
});

export async function openSession(ctx: Context, userId: string): Promise<void> {
  const { token, expiresAt } = await startSession(ctx, userId);
  await writeCookie(SESSION, token, Math.floor((expiresAt - ctx.now()) / 1000));
}

export async function closeSession(ctx: Context): Promise<void> {
  const token = await readCookie(SESSION);
  if (token) await endSession(ctx, token);
  await writeCookie(SESSION, "", 0);
}
