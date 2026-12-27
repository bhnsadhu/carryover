import assert from "node:assert/strict";
import { test } from "node:test";
import { MINUTE } from "../../src/engine/time.ts";
import { syncSource } from "../../src/server/sync.ts";
import { dashboardView, latestCheck } from "../../src/web/view.ts";
import { connect, createWorld, invite } from "../support/server.ts";

test("never promises a check sooner than the schedule can keep", () => {
  const start = Date.UTC(2027, 0, 4, 15);
  // Runs start at a random moment in each quarter hour. The far ends are the hard cases.
  for (const [even, odd] of [[0, 14.9], [14.9, 0], [0, 0], [14.9, 14.9]] as const) {
    const runs = Array.from({ length: 8 }, (_, quarter) => start + (quarter * 15 + (quarter % 2 ? odd : even)) * MINUTE);
    for (let minute = 0; minute < 60; minute++) {
      const due = start + minute * MINUTE;
      const promised = latestCheck(due, start);
      assert.ok(runs.find((run) => run >= due)! <= promised);
      assert.ok(promised - due <= 30 * MINUTE);
    }
  }
});

test("counts from now when a check is overdue", () => {
  const now = Date.UTC(2027, 0, 4, 15, 20);
  assert.equal(latestCheck(now - 90 * MINUTE, now), Date.UTC(2027, 0, 4, 15, 45));
});

test("an empty calendar reads as connected, not as something that failed", async () => {
  const world = await createWorld();
  try {
    const id = await connect(world, "link");
    const look = async () => {
      await syncSource(world.ctx, id);
      const { subtitle, feed } = await dashboardView(world.ctx, world.user);
      return [subtitle.split(". ")[0], ...feed.flatMap(({ entries }) => entries.map(({ verb, title, note }) => [verb, title, note].filter(Boolean).join(" ")))];
    };
    assert.deepEqual(await look(), ["No events to copy yet", "Connected with no events to copy yet"]);
    invite(world, "first", 2);
    assert.deepEqual(await look(), ["1 event copied", "Added Meeting first", "Connected with no events to copy yet"]);
  } finally {
    await world.close();
  }
});
