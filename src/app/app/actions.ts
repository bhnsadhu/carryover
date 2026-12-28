"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { changeSettings, checkNow, connectLink, deleteAccount, disconnect, ownSource, pause, recreateCalendar, resume } from "../../server/accounts.ts";
import type { Context } from "../../server/context.ts";
import { UserError } from "../../server/errors.ts";
import { forLog } from "../../server/http.ts";
import type { Source, User } from "../../server/store.ts";
import { syncAfterwards } from "../../web/catch-up.ts";
import { getContext } from "../../web/context.ts";
import { closeSession, currentUser } from "../../web/session.ts";

export interface ActionResult {
  error: string | null;
}

const DONE: ActionResult = { error: null };

/**
 * Every action below starts here. Anyone can send a request to an action, so who is asking
 * is read from the session each time and never from the form.
 */
async function asUser(run: (ctx: Context, user: User) => Promise<void>): Promise<ActionResult> {
  const user = await currentUser();
  if (!user) redirect("/app");
  const ctx = await getContext();
  try {
    await run(ctx, user);
    return DONE;
  } catch (error) {
    if (error instanceof UserError) return { error: error.message };
    // Next.js moves people to another page by throwing, and that has to get through.
    if (typeof (error as { digest?: unknown }).digest === "string") throw error;
    console.error("Dashboard action failed:", forLog(error));
    return { error: "That didn’t work. Please try again in a minute." };
  }
}

function withSource(form: FormData, run: (ctx: Context, source: Source, user: User) => Promise<void>): Promise<ActionResult> {
  return asUser(async (ctx, user) => {
    await run(ctx, await ownSource(ctx, user, String(form.get("source") ?? "")), user);
    refresh();
  });
}

export async function connectLinkAction(_: ActionResult, form: FormData): Promise<ActionResult> {
  return asUser(async (ctx, user) => {
    const replaces = form.get("replaces");
    const preview = await connectLink(ctx, user, String(form.get("link") ?? "").slice(0, 2_000), replaces ? String(replaces) : undefined);
    syncAfterwards(ctx, preview.sourceId);
    if (preview.availabilityOnly) redirect("/app?notice=busy_only");
    redirect("/app");
  });
}

export async function checkNowAction(): Promise<ActionResult> {
  return asUser(async (ctx, user) => {
    for (const id of await checkNow(ctx, user)) syncAfterwards(ctx, id);
    refresh();
  });
}

export async function saveSettingsAction(_: ActionResult, form: FormData): Promise<ActionResult> {
  return withSource(form, async (ctx, source) => {
    const reminder = form.get("reminder");
    await changeSettings(ctx, source, {
      skipDuplicates: form.has("duplicates") ? form.get("duplicates") === "skip" : source.skipDuplicates,
      fallbackReminder: reminder === null ? source.fallbackReminder : reminder === "none" ? null : Number(reminder),
    });
    syncAfterwards(ctx, source.id);
  });
}

export async function pauseAction(_: ActionResult, form: FormData): Promise<ActionResult> {
  return withSource(form, (ctx, source) => pause(ctx, source));
}

export async function resumeAction(_: ActionResult, form: FormData): Promise<ActionResult> {
  return withSource(form, async (ctx, source) => {
    await resume(ctx, source);
    syncAfterwards(ctx, source.id);
  });
}

export async function recreateAction(_: ActionResult, form: FormData): Promise<ActionResult> {
  return withSource(form, async (ctx, source) => {
    await recreateCalendar(ctx, source);
    syncAfterwards(ctx, source.id);
  });
}

export async function disconnectAction(_: ActionResult, form: FormData): Promise<ActionResult> {
  return withSource(form, async (ctx, source, user) => {
    const isClean = await disconnect(ctx, user, source, { deleteCalendar: form.get("copies") === "delete" });
    if (!isClean) redirect("/app?notice=calendar_left");
  });
}

export async function signOutAction(): Promise<void> {
  if (await currentUser()) await closeSession(await getContext());
  redirect("/");
}

export async function deleteAccountAction(_: ActionResult, form: FormData): Promise<ActionResult> {
  return asUser(async (ctx, user) => {
    const isAllGone = await deleteAccount(ctx, user, { deleteCalendars: form.get("copies") === "delete" });
    await closeSession(ctx);
    redirect(isAllGone ? "/app?notice=deleted" : "/app?notice=deleted_calendar_left");
  });
}
