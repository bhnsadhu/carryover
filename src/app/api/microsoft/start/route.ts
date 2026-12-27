import { getContext, isReady } from "../../../../web/context.ts";
import { beginHandshake, goTo } from "../../../../web/handshake.ts";
import { currentUser } from "../../../../web/session.ts";

export async function GET() {
  const user = await currentUser();
  if (!isReady() || !user) return goTo("/app");
  const ctx = await getContext();
  if (!ctx.microsoft) return goTo("/app");
  return goTo(ctx.microsoft.authUrl(await beginHandshake(ctx, { provider: "microsoft", userId: user.id })));
}
