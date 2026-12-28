import type { NextRequest } from "next/server";
import { connectMicrosoft } from "../../../../server/accounts.ts";
import { UserError } from "../../../../server/errors.ts";
import { forLog } from "../../../../server/http.ts";
import { syncAfterwards } from "../../../../web/catch-up.ts";
import { getContext } from "../../../../web/context.ts";
import { finishHandshake, goTo, goToNotice } from "../../../../web/handshake.ts";
import { isNotice } from "../../../../web/notices.ts";
import { currentUser } from "../../../../web/session.ts";

export const maxDuration = 300;

/** Microsoft's codes for "an administrator has to allow this first". */
const NEEDS_APPROVAL = /AADSTS(90094|900941|90095|50105|53003)\b/;

export async function GET(request: NextRequest) {
  const answer = request.nextUrl.searchParams;
  try {
    const ctx = await getContext();
    const [handshake, user] = [await finishHandshake(ctx, "microsoft", answer.get("state")), await currentUser()];
    if (!ctx.microsoft || !handshake || !user || handshake.userId !== user.id) return goToNotice("expired");
    const code = answer.get("code");
    if (!code) {
      if (NEEDS_APPROVAL.test(answer.get("error_description") ?? "")) return goToNotice("school_approval");
      return goToNotice(answer.get("error") === "access_denied" ? "cancelled" : "microsoft_failed");
    }
    const sourceId = await connectMicrosoft(ctx, user, await ctx.microsoft.exchange(code, handshake, ctx.now()));
    syncAfterwards(ctx, sourceId);
    return goTo("/app");
  } catch (error) {
    if (error instanceof UserError && isNotice(error.code)) return goToNotice(error.code);
    console.error("Microsoft sign-in failed:", forLog(error));
    return goToNotice("microsoft_failed");
  }
}
