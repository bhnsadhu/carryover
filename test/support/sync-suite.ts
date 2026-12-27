import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import { DAY, HOUR, MINUTE } from "../../src/engine/time.ts";
import { recreateCalendar } from "../../src/server/accounts.ts";
import { type Source, type SourceKind, getSource, listActivity } from "../../src/server/store.ts";
import { sweep } from "../../src/server/sweep.ts";
import { syncSource } from "../../src/server/sync.ts";
import { type World, actual, connect, createWorld, expected, invite, silenceExpectedErrors } from "./server.ts";

const NEW_COPY = /POST \/google\/calendar\/v3\/calendars\/.+\/events/;
const says = (code: number, reason: string) => ({ error: { code, message: reason, errors: [{ reason }] } });

/** Both routes have to pass exactly the same tests. */
export function syncSuite(kind: SourceKind): void {
  silenceExpectedErrors();
  describe(`through ${kind === "link" ? "a calendar link" : "Microsoft sign-in"}`, () => {
    let world: World;
    let id: string;
    const sync = () => syncSource(world.ctx, id);
    const source = async () => (await getSource(world.ctx, id)) as Source;
    const activity = async () => (await listActivity(world.ctx, world.user.id)).map(({ kind: what, title }) => `${what}: ${title}`);
    const inStep = () => assert.deepEqual(actual(world), expected(world));

    afterEach(() => world.close());
    beforeEach(async () => {
      world = await createWorld();
      for (let i = 1; i <= 6; i++) invite(world, `m${i}`, i);
      id = await connect(world, kind);
    });

    test("copies everything once, then leaves Google alone", async () => {
      assert.equal(await sync(), "synced");
      inStep();
      assert.equal(world.outside.copies().length, 6);
      const writes = world.outside.countWrites();
      assert.equal(await sync(), "unchanged");
      assert.equal(world.outside.countWrites(), writes);
      assert.deepEqual(await activity(), ["first: null"]);
    });

    test("follows moves, renames, cancellations and deletions", async () => {
      await sync();
      invite(world, "m1", 9);
      invite(world, "m2", 2, { subject: "Renamed" });
      invite(world, "m3", 3, { isCancelled: true, showAs: "free" });
      world.outside.outlook.delete("m4");
      invite(world, "m7", 7);
      assert.equal(await sync(), "synced");
      inStep();
      assert.deepEqual((await activity()).filter((line) => !line.startsWith("first")).sort(), ["added: Meeting m7", "cancelled: Meeting m3", "moved: Meeting m1", "removed: Meeting m4", "updated: Renamed"].sort());
    });

    test("a reply lost on the way back doesn't create a second copy", async () => {
      world.outside.fail(NEW_COPY, 503, {}, { times: 3, afterwards: true });
      assert.equal(await sync(), "synced");
      inStep();
    });

    test("losing every record of past copies doesn't create duplicates", async () => {
      await sync();
      await world.db.query("delete from links");
      await world.db.query("update sources set fingerprint = null");
      assert.equal(await sync(), "synced");
      inStep();
    });

    test("keeps what it managed when Google goes down, and finishes later", async () => {
      await sync();
      invite(world, "m8", 8);
      world.outside.fail(/POST \/google\/calendar/, 503, {}, { times: 99 });
      assert.equal(await sync(), "failed");
      assert.equal((await source()).failures, 1);
      assert.equal(world.outside.copies().length, 6);
      world.outside.recover();
      assert.equal(await sync(), "synced");
      inStep();
      assert.equal((await source()).failures, 0);
    });

    test("waits longer after each failure, but never gives up", async () => {
      world.outside.fail(kind === "link" ? /GET \/owa/ : /GET \/graph/, 503, {}, { times: 999 });
      const waits: number[] = [];
      for (let i = 0; i < 9; i++) {
        await sync();
        waits.push(((await source()).nextCheckAt.getTime() - world.ctx.now()) / HOUR);
      }
      assert.ok(waits[1]! > waits[0]! && waits.at(-1) === 6);
      assert.equal((await source()).state, "active");
    });

    test("carries on when an access token dies early", async () => {
      await sync();
      invite(world, "m8", 8);
      world.outside.expireAccess();
      assert.equal(await sync(), "synced");
      inStep();
    });

    test("puts back a copy that was edited or deleted on Google, once a day", async () => {
      await sync();
      const [first, second] = world.outside.copies();
      first!.summary = "Edited by hand";
      first!.colorId = "11";
      second!.status = "cancelled";
      assert.equal(await sync(), "unchanged");
      world.later(DAY + MINUTE);
      assert.equal(await sync(), "synced");
      inStep();
      assert.equal(world.outside.copies().find(({ id: copy }) => copy === first!.id)!.colorId, "11", "your colors survive");
      assert.ok((await activity()).some((line) => line.startsWith("restored")));
    });

    test("stops when you delete the Google calendar, and starts over when asked", async () => {
      await sync();
      world.outside.calendars.clear();
      invite(world, "m8", 8);
      assert.equal(await sync(), "stopped");
      assert.equal((await source()).state, "calendar_missing");
      assert.equal(world.outside.calendars.size, 0, "it is not recreated behind your back");
      await recreateCalendar(world.ctx, await source());
      assert.equal(await sync(), "synced");
      inStep();
    });

    test("one \"not found\" from Google doesn't count as a deleted calendar", async () => {
      // It can take Google a moment to know a new calendar everywhere.
      world.outside.fail(NEW_COPY, 404, says(404, "notFound"), { times: 16 });
      assert.equal(await sync(), "synced");
      inStep();
      invite(world, "m8", 8);
      world.outside.fail(NEW_COPY, 404, says(404, "notFound"), { times: 2 });
      assert.equal(await sync(), "synced");
      inStep();
    });

    test("goes on, only slower, when Google says it is too much", async () => {
      await sync();
      invite(world, "m8", 8);
      world.outside.fail(NEW_COPY, 403, says(403, "rateLimitExceeded"), { times: 6 });
      assert.equal(await sync(), "synced");
      inStep();
    });

    test("doesn't believe an empty calendar straight away", async () => {
      await sync();
      const saved = [...world.outside.outlook];
      world.outside.outlook.clear();
      assert.equal(await sync(), "partial");
      assert.equal(world.outside.copies().length, 6);

      saved.forEach(([key, event]) => world.outside.outlook.set(key, event));
      assert.equal(await sync(), "synced");
      inStep();
      assert.equal((await source()).heldSince, null);

      world.outside.outlook.clear();
      await sync();
      world.later(11 * MINUTE);
      assert.equal(await sync(), "synced");
      assert.equal(world.outside.copies().length, 0, "the second look settles it");
    });

    test("keeps finished meetings as history", async () => {
      await sync();
      world.later(20 * DAY);
      world.outside.outlook.clear();
      await sync();
      assert.equal(world.outside.copies().length, 6);
    });

    test("two syncs at once: one works, one steps aside", async () => {
      const outcomes = await Promise.all([sync(), sync(), sync()]);
      assert.deepEqual(outcomes.sort(), ["busy", "busy", "synced"]);
      inStep();
    });

    test("one event Google refuses doesn't block the others", async () => {
      world.outside.fail(NEW_COPY, 400, says(400, "invalid"));
      assert.equal(await sync(), "synced");
      assert.equal(world.outside.copies().length, 5);
      assert.ok((await source()).problems);
    });

    test("neither does a deleted copy that Google won't bring back", async () => {
      await sync();
      world.outside.copies()[0]!.status = "cancelled";
      await world.db.query("delete from links");
      invite(world, "m8", 8);
      world.outside.fail(/PUT \/google/, 404, says(404, "notFound"));
      assert.equal(await sync(), "synced");
      assert.equal(world.outside.copies().length, 6);
      assert.ok((await source()).problems);
    });

    test("asks for a new Google sign-in when access is removed there", async () => {
      await sync();
      invite(world, "m8", 8);
      world.outside.revoke("google");
      assert.equal(await sync(), "stopped");
      const [user] = await world.db.query<{ state: string }>("select google_state as state from users");
      assert.equal(user!.state, "reconnect");
    });

    test("the scheduled check picks up what is due and skips what isn't", async () => {
      assert.deepEqual(await sweep(world.ctx), { synced: 1 });
      assert.deepEqual(await sweep(world.ctx), {});
      invite(world, "m8", 8);
      // A run can start late in one quarter hour and early in the next. Both have to count.
      world.later(6 * MINUTE);
      assert.deepEqual(await sweep(world.ctx), { synced: 1 });
      inStep();
    });
  });
}

