import { MINUTE } from "../engine/time.ts";
import type { Context } from "./context.ts";
import { sameText } from "./crypto.ts";
import { markChanged, updateSource } from "./store.ts";
import { clientState, readNotifyToken } from "./subscription.ts";

interface Notification {
  clientState?: string;
  lifecycleEvent?: "reauthorizationRequired" | "subscriptionRemoved" | "missed";
}

/**
 * Handles a message from Microsoft. Returns the calendar to sync, or null if the message
 * isn't genuine. The change is recorded before returning, so nothing is lost if the sync
 * that follows never runs: the next scheduled check sees it.
 */
export async function receiveNotification(ctx: Context, token: string, body: unknown): Promise<string | null> {
  const sourceId = readNotifyToken(ctx, token);
  if (!sourceId) return null;
  const messages = (body as { value?: Notification[] } | null)?.value;
  const expected = clientState(ctx, sourceId);
  const genuine = Array.isArray(messages) ? messages.filter((message) => sameText(String(message?.clientState), expected)) : [];
  if (!genuine.length) return null;

  const events = new Set(genuine.map((message) => message.lifecycleEvent));
  if (events.has("subscriptionRemoved")) await updateSource(ctx, sourceId, { subscriptionId: null, subscriptionExpiresAt: null });
  // Looking almost expired makes the next sync renew it, which is how access is confirmed.
  else if (events.has("reauthorizationRequired")) await updateSource(ctx, sourceId, { subscriptionExpiresAt: new Date(ctx.now() + 5 * MINUTE) });
  return (await markChanged(ctx, sourceId)) ? sourceId : null;
}
