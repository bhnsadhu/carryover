import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import { DAY, HOUR } from "../../src/engine/time.ts";
import { connectLink } from "../../src/server/accounts.ts";
import { getSource, listActivity } from "../../src/server/store.ts";
import { sweep } from "../../src/server/sweep.ts";
import { syncSource, warningId } from "../../src/server/sync.ts";
import { type World, actual, connect, createWorld, expected, invite, silenceExpectedErrors } from "../support/server.ts";

silenceExpectedErrors();

describe("when Outlook access ends", () => {
  let world: World;
  afterEach(() => world.close());
  beforeEach(async () => {
    world = await createWorld();
    for (let i = 1; i <= 4; i++) invite(world, `m${i}`, i);
  });

  test("Microsoft: warns on your calendar, keeps the copies, and recovers cleanly", async () => {
    const id = await connect(world, "microsoft");
    await syncSource(world.ctx, id);
    world.outside.revoke("microsoft");
    assert.equal(await syncSource(world.ctx, id), "failed");
    assert.equal((await getSource(world.ctx, id))!.state, "reconnect");
    const warning = world.outside.copies().find((copy) => copy.id === warningId(id))!;
    assert.match(warning.summary!, /Outlook stopped syncing/);
    assert.equal(world.outside.copies().length, 5);

    invite(world, "m9", 9);
    assert.equal(await connect(world, "microsoft"), id, "signing in again mends the same connection");
    assert.equal(await syncSource(world.ctx, id), "synced");
    assert.deepEqual(actual(world), expected(world));
    assert.equal(world.outside.calendars.size, 1);
  });

  test("link: forgives a hiccup, reports a dead link, and accepts a new one", async () => {
    const id = await connect(world, "link");
    await syncSource(world.ctx, id);
    world.outside.published = false;
    await syncSource(world.ctx, id);
    assert.equal((await getSource(world.ctx, id))!.state, "active");
    for (let i = 0; i < 3; i++) await syncSource(world.ctx, id);
    assert.equal((await getSource(world.ctx, id))!.state, "reconnect");
    assert.equal(world.outside.copies().length, 5, "four meetings and one warning");

    world.outside.published = true;
    const { sourceId } = await connectLink(world.ctx, world.user, world.outside.link.replace("xyz", "new"), id);
    assert.equal(sourceId, id);
    assert.equal(await syncSource(world.ctx, id), "synced");
    assert.deepEqual(actual(world), expected(world));
  });

  test("link: comes back to life by itself when the old one works again", async () => {
    const id = await connect(world, "link");
    await syncSource(world.ctx, id);
    world.outside.published = false;
    for (let i = 0; i < 4; i++) await syncSource(world.ctx, id);
    assert.deepEqual(await sweep(world.ctx), {}, "not worth another look yet");
    for (let day = 0; day < 3; day++) {
      world.later(DAY);
      assert.deepEqual(await sweep(world.ctx), { failed: 1 });
    }

    world.outside.published = true;
    invite(world, "m9", 9);
    world.later(6 * HOUR);
    assert.deepEqual(await sweep(world.ctx), { synced: 1 });
    assert.equal((await getSource(world.ctx, id))!.state, "active");
    assert.deepEqual(actual(world), expected(world), "and the warning is off the calendar");
    const said = (await listActivity(world.ctx, world.user.id)).map(({ kind }) => kind).filter((kind) => /connected/.test(kind));
    assert.deepEqual(said, ["reconnected", "disconnected"], "each said once");
  });

  test("link: copies keep their titles when Outlook only publishes busy times", async () => {
    const id = await connect(world, "link");
    await syncSource(world.ctx, id);
    world.outside.showsTitles = false;
    for (let i = 0; i < 4; i++) assert.equal(await syncSource(world.ctx, id), "failed");
    const source = (await getSource(world.ctx, id))!;
    assert.equal(source.state, "reconnect");
    assert.match(source.lastError!, /only says when you’re busy/);
    assert.equal(world.outside.copies().filter(({ summary }) => /^Meeting/.test(summary!)).length, 4);

    const { availabilityOnly } = await connectLink(world.ctx, world.user, world.outside.link);
    assert.ok(availabilityOnly, "pasting it again comes with a notice");
    assert.equal(await syncSource(world.ctx, id), "synced");
    assert.deepEqual(world.outside.copies().map(({ summary }) => summary), ["Busy", "Busy", "Busy", "Busy"]);
  });

  test("a half-read Outlook never deletes anything", async () => {
    world.outside.pageSize = 2;
    const id = await connect(world, "microsoft");
    await syncSource(world.ctx, id);
    let pages = 0;
    const real = globalThis.fetch;
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).includes("calendarView") && ++pages > 1) return new Response("{}", { status: 200 });
      return real(input, init);
    }) as typeof fetch;
    try {
      assert.equal(await syncSource(world.ctx, id), "failed");
    } finally {
      globalThis.fetch = real;
    }
    assert.equal(world.outside.copies().length, 4);
  });
});
