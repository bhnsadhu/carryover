import assert from "node:assert/strict";
import { test } from "node:test";
import { MINUTE } from "../../src/engine/time.ts";
import { latestCheck } from "../../src/web/view.ts";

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
