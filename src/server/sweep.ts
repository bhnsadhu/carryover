import { DAY } from "../engine/time.ts";
import type { Context } from "./context.ts";
import { type Outcome, syncSource } from "./sync.ts";

const PARALLEL = 4;
const STOP_STARTING_AFTER = 200_000;
const KEEP_ACTIVITY = 30 * DAY;

/** The scheduled check. Picks up everything that is due, was missed, or failed last time, dead links included. */
export async function sweep(ctx: Context): Promise<Partial<Record<Outcome, number>>> {
  const now = new Date(ctx.now());
  const due = await ctx.db.query<{ id: string }>(
    `select s.id from sources s join users u on u.id = s.user_id
     where u.google_state = 'ok'
       and ((s.state = 'active' and (s.next_check_at <= $1 or (s.changes > s.synced_changes and s.failures = 0)))
         or (s.state = 'reconnect' and s.kind = 'link' and s.next_check_at <= $1))
       and (s.lease_until is null or s.lease_until < $1)
     order by s.next_check_at limit 200`,
    [now],
  );

  const started = Date.now();
  const outcomes: Partial<Record<Outcome, number>> = {};
  let next = 0;
  const worker = async () => {
    while (next < due.length && Date.now() - started < STOP_STARTING_AFTER) {
      const { id } = due[next++]!;
      // One calendar's trouble must not stop the others.
      const outcome = await syncSource(ctx, id).catch((error): Outcome => {
        console.error("Sync crashed", { source: id, error: error instanceof Error ? error.message : String(error) });
        return "failed";
      });
      outcomes[outcome] = (outcomes[outcome] ?? 0) + 1;
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, worker));

  await ctx.db.query("delete from sessions where expires_at < $1", [now]);
  await ctx.db.query("delete from activity where created_at < $1", [new Date(ctx.now() - KEEP_ACTIVITY)]);
  return outcomes;
}
