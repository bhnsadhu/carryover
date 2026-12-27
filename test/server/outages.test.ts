import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import { connectLink } from "../../src/server/accounts.ts";
import { getSource } from "../../src/server/store.ts";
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
