import { sameText } from "../../../server/crypto.ts";
import { sweep } from "../../../server/sweep.ts";
import { getContext, isReady } from "../../../web/context.ts";

export const maxDuration = 300;

/**
 * The scheduled check. On Vercel this is a private function that only the scheduler can
 * reach. Anywhere else, call it with `Authorization: Bearer $CRON_SECRET`.
 */
function isAllowed(request: Request): boolean {
  if (process.env.VERCEL && request.headers.get("ce-type") === "com.vercel.schedule.v1beta") return true;
  const secret = process.env.CRON_SECRET;
  return Boolean(secret) && sameText(request.headers.get("authorization") ?? "", `Bearer ${secret}`);
}

export async function POST(request: Request) {
  if (!isAllowed(request)) return new Response("Not found", { status: 404 });
  // A deployment that is still being set up has nothing to check, and shouldn't log an error every 15 minutes.
  if (!isReady()) return Response.json({ skipped: "not set up yet" });
  return Response.json(await sweep(await getContext()));
}
