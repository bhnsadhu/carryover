import assert from "node:assert/strict";
import { test } from "node:test";
import { DAY } from "../../src/engine/time.ts";
import { syncSource } from "../../src/server/sync.ts";
import { actual, connect, createWorld, expected, invite } from "../support/server.ts";
import { syncSuite } from "../support/sync-suite.ts";

syncSuite("link");

test("an event too far away for the link arrives by itself once it is near enough", async () => {
  const world = await createWorld();
  try {
    invite(world, "near", 100);
    invite(world, "far", 200);
    const id = await connect(world, "link");
    assert.equal(await syncSource(world.ctx, id), "synced");
    assert.deepEqual(world.outside.copies().map(({ summary }) => summary), ["Meeting near"]);
    world.later(30 * DAY);
    assert.equal(await syncSource(world.ctx, id), "synced");
    assert.deepEqual(actual(world), expected(world));
  } finally {
    await world.close();
  }
});
