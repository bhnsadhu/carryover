import type { NextRequest } from "next/server";
import { signIn } from "../../../../server/accounts.ts";
import { UserError } from "../../../../server/errors.ts";
import { forLog } from "../../../../server/http.ts";
import { catchUpAfterwards } from "../../../../web/catch-up.ts";
import { getContext } from "../../../../web/context.ts";
import { beginHandshake, finishHandshake, goTo, goToNotice } from "../../../../web/handshake.ts";
import { isNotice } from "../../../../web/notices.ts";
import { openSession } from "../../../../web/session.ts";

export const maxDuration = 300;

export async function GET(request: NextRequest) {
  const answer = request.nextUrl.searchParams;
  try {
    const ctx = await getContext();
    const handshake = await finishHandshake(ctx, "google", answer.get("state"));
    if (!handshake) return goToNotice("expired");
    const code = answer.get("code");
    if (!code) return goToNotice(answer.get("error") === "access_denied" ? "cancelled" : "google_failed");

    const result = await ctx.google.exchange(code, handshake, ctx.now());
    const userId = await signIn(ctx, result, handshake.timeZone);
    if (!userId) {
      // Google only hands out lasting access on its consent screen, and skipped it this time.
      if (handshake.askAgain) return goToNotice("google_failed");
      const retry = await beginHandshake(ctx, { provider: "google", timeZone: handshake.timeZone, askAgain: true });
      return goTo(ctx.google.authUrl(retry, { askAgain: true, loginHint: result.profile.email }));
    }
    await openSession(ctx, userId);
    catchUpAfterwards(ctx, userId);
    return goTo("/app");
  } catch (error) {
    if (error instanceof UserError && isNotice(error.code)) return goToNotice(error.code);
    console.error("Google sign-in failed:", forLog(error));
    return goToNotice("google_failed");
  }
}
