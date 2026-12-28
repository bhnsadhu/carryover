import { DAY } from "../engine/time.ts";
import type { Context } from "./context.ts";
import { Disconnected } from "./errors.ts";
import { forLog } from "./http.ts";
import type { Source, SourcePatch } from "./store.ts";

const RENEW_BEFORE = 4 * DAY;

/**
 * Notifications go to an address only Carryover could have made up. A forged one is turned
 * away before it touches the database.
 */
export function notifyPath(ctx: Context, sourceId: string): string {
  return `/api/notify/${sourceId}.${ctx.vault.sign(sourceId, "notify")}`;
}

export function readNotifyToken(ctx: Context, token: string): string | null {
  const [sourceId = "", signature = ""] = token.split(".");
  return /^[0-9a-f-]{36}$/.test(sourceId) && ctx.vault.isSigned(sourceId, "notify", signature) ? sourceId : null;
}

export const clientState = (ctx: Context, sourceId: string) => ctx.vault.sign(sourceId, "client-state");

/** Keeps Microsoft's change notifications alive. Without them Carryover still works, just by polling. */
export async function ensureSubscription(ctx: Context, source: Source, accessToken: string): Promise<{ live: boolean; patch: SourcePatch }> {
  const { microsoft, config, now } = ctx;
  if (!microsoft || (!config.appUrl.startsWith("https://") && !config.extraLinkHosts.length)) return { live: false, patch: {} };
  const expiresAt = source.subscriptionExpiresAt?.getTime() ?? 0;
  if (source.subscriptionId && expiresAt - now() > RENEW_BEFORE) return { live: true, patch: {} };
  try {
    const renewed = source.subscriptionId && expiresAt > now() ? await microsoft.renew(accessToken, source.subscriptionId, now()) : null;
    if (renewed) return { live: true, patch: { subscriptionExpiresAt: new Date(renewed) } };
    const created = await microsoft.subscribe(accessToken, `${config.appUrl}${notifyPath(ctx, source.id)}`, clientState(ctx, source.id), now());
    return { live: true, patch: { subscriptionId: created.id, subscriptionExpiresAt: new Date(created.expiresAt) } };
  } catch (error) {
    if (error instanceof Disconnected) throw error;
    console.error("Could not set up change notifications, polling instead:", forLog(error));
    return { live: expiresAt > now(), patch: {} };
  }
}
