import type { NextRequest } from "next/server";
import { forLog } from "../../../../server/http.ts";
import { getContext, isReady } from "../../../../web/context.ts";
import { beginHandshake, goTo, goToNotice } from "../../../../web/handshake.ts";
import { currentUser } from "../../../../web/session.ts";

export async function GET(request: NextRequest) {
  if (!isReady()) return goToNotice("not_ready");
  const again = request.nextUrl.searchParams.has("again");
  const user = await currentUser();
  if (user && !again) return goTo("/app");

  try {
    const ctx = await getContext();
    const handshake = await beginHandshake(ctx, { provider: "google", timeZone: request.nextUrl.searchParams.get("tz")?.slice(0, 64) ?? null, askAgain: again });
    return goTo(ctx.google.authUrl(handshake, { askAgain: again, ...(user ? { loginHint: user.email } : {}) }));
  } catch (error) {
    console.error("Could not start Google sign-in:", forLog(error));
    return goToNotice("google_failed");
  }
}
