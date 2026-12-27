import type { NextRequest } from "next/server";
import { receiveNotification } from "../../../../server/notify.ts";
import { readNotifyToken } from "../../../../server/subscription.ts";
import { syncAfterwards } from "../../../../web/catch-up.ts";
import { getContext, isReady } from "../../../../web/context.ts";

export const maxDuration = 300;

const MAX_BODY = 200_000;

/** Microsoft calls this when an Outlook calendar changes. It wants an answer within three seconds. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!isReady()) return new Response(null, { status: 404 });
  const ctx = await getContext();
  if (!readNotifyToken(ctx, token)) return new Response(null, { status: 404 });

  // Sent once while subscribing, to check that this address really is ours.
  const check = request.nextUrl.searchParams.get("validationToken");
  if (check !== null) return new Response(check, { headers: { "content-type": "text/plain; charset=utf-8", "x-content-type-options": "nosniff" } });

  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY) return new Response(null, { status: 413 });
  const body: unknown = await request.json().catch(() => null);
  const sourceId = await receiveNotification(ctx, token, body);
  if (sourceId) syncAfterwards(ctx, sourceId);
  // The same answer either way, so a forger learns nothing and Microsoft doesn't keep retrying.
  return new Response(null, { status: 202 });
}
