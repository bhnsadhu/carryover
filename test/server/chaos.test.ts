import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { DAY, HOUR } from "../../src/engine/time.ts";
import type { SourceKind } from "../../src/server/store.ts";
import { syncSource } from "../../src/server/sync.ts";
import { type World, actual, connect, createWorld, expected, invite, silenceExpectedErrors } from "../support/server.ts";

silenceExpectedErrors();
let world: World;
afterEach(() => world.close());

/** Repeatable randomness, so a failure can be replayed from its seed. */
function dice(seed: number): (sides: number) => number {
  let state = seed;
  return (sides) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state / 2 ** 32) * sides);
  };
}

const FAULTS: [RegExp, number, boolean][] = [
  [/POST \/google\/calendar\/v3\/calendars\/.+\/events/, 503, false],
  [/POST \/google\/calendar\/v3\/calendars\/.+\/events/, 503, true],
  [/PATCH \/google/, 500, true],
  [/PATCH \/google/, 429, false],
  [/DELETE \/google/, 503, true],
  [/GET \/(graph|owa)/, 502, false],
  [/POST \/(google|microsoft)\/token/, 503, false],
];

for (const kind of ["microsoft", "link"] as SourceKind[]) {
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    test(`random edits and failures always end in step (${kind}, seed ${seed})`, async (t) => {
      world = await createWorld();
      const roll = dice(seed * 7919);
      world.outside.pageSize = 3 + roll(6);
      // Without this the test would have to know which events are still too far away for a link.
      world.outside.reach = Infinity;
      const id = await connect(world, kind);
      for (let step = 0; step < 40; step++) {
        const key = `m${roll(25)}`;
        const action = roll(12);
        if (action < 5) invite(world, key, 1 + roll(300), { subject: `${key} v${step}` });
        else if (action < 7) world.outside.outlook.delete(key);
        else if (action === 7) invite(world, key, 1 + roll(300), { isCancelled: true, showAs: "free" });
        else if (action === 8) world.outside.expireAccess();
        else {
          const [match, status, afterwards] = FAULTS[roll(FAULTS.length)]!;
          world.outside.fail(match, status, {}, { times: 1 + roll(9), afterwards });
        }
        if (roll(3) === 0) await Promise.all([syncSource(world.ctx, id), syncSource(world.ctx, id)]);
        if (roll(6) === 0) world.later(roll(20) * HOUR);
        if (roll(15) === 0) await world.db.query("delete from links where id in (select id from links limit 3)");
      }
      world.outside.recover();
      // One daily check, plus a second look in case the last change removed most events at once.
      for (let i = 0; i < 2; i++) {
        world.later(DAY + HOUR);
        await syncSource(world.ctx, id);
      }
      assert.deepEqual(actual(world), expected(world));
      const { failures, repeats } = world.outside.tally;
      t.diagnostic(`${failures} failures, ${repeats} second copies turned away`);
    });
  }
}
