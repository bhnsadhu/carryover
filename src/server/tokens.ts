import { MINUTE } from "../engine/time.ts";
import type { Context } from "./context.ts";
import { Disconnected } from "./errors.ts";
import { type Source, type User, updateSource } from "./store.ts";

const isFresh = (expiresAt: Date | null, now: number) => expiresAt !== null && expiresAt.getTime() - now > 3 * MINUTE;

export async function googleToken({ db, vault, google, now }: Context, user: User): Promise<string> {
  const context = `google:${user.id}`;
  if (user.accessToken && isFresh(user.accessExpiresAt, now())) return vault.open(user.accessToken, context);
  if (!user.refreshToken) throw new Disconnected("google", "Google access has ended");
  const tokens = await google.refresh(vault.open(user.refreshToken, context), now());
  await db.query("update users set access_token = $2, access_expires_at = $3 where id = $1", [user.id, vault.seal(tokens.accessToken, context), new Date(tokens.expiresAt)]);
  return tokens.accessToken;
}

export async function microsoftToken(ctx: Context, source: Source): Promise<string> {
  const { vault, microsoft, now } = ctx;
  const context = `source:${source.id}`;
  if (source.accessToken && isFresh(source.accessExpiresAt, now())) return vault.open(source.accessToken, context);
  if (!microsoft) throw new Error("Microsoft sign-in is not set up on this server");
  const tokens = await microsoft.refresh(vault.open(source.secret, context), now());
  await updateSource(ctx, source.id, {
    accessToken: vault.seal(tokens.accessToken, context),
    accessExpiresAt: new Date(tokens.expiresAt),
    // Microsoft hands out a new refresh token each time. Saving it is what keeps access alive for good.
    ...(tokens.refreshToken ? { secret: vault.seal(tokens.refreshToken, context) } : {}),
  });
  return tokens.accessToken;
}
