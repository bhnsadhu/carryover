import { after } from "next/server";
import type { Context } from "../server/context.ts";
import { listSources } from "../server/store.ts";
import { syncSource } from "../server/sync.ts";

/** Syncs once the page has been sent, so nobody waits for it. A missed run is caught by the next scheduled check. */
export function syncAfterwards(ctx: Context, sourceId: string): void {
  after(() => syncSource(ctx, sourceId));
}

export function catchUpAfterwards(ctx: Context, userId: string): void {
  after(async () => {
    const behind = (await listSources(ctx, userId)).filter((source) => source.state === "active" && source.changes > source.syncedChanges);
    await Promise.all(behind.map(({ id }) => syncSource(ctx, id)));
  });
}
