import assert from "node:assert/strict";
import { test } from "node:test";
import { timed, wallClockToInstant } from "../../src/engine/time.ts";

const convert = (wallClock: string, zone: string) => new Date(wallClockToInstant(Date.parse(`${wallClock}Z`), zone)).toISOString();

test("ordinary times on both sides of a clock change", () => {
  assert.equal(convert("2026-10-31T09:00:00", "America/New_York"), "2026-10-31T13:00:00.000Z");
  assert.equal(convert("2026-11-01T09:00:00", "America/New_York"), "2026-11-01T14:00:00.000Z");
  assert.equal(convert("2026-10-22T09:00:00", "Asia/Kolkata"), "2026-10-22T03:30:00.000Z");
});

test("a time that happens twice means the first one", () => {
  assert.equal(convert("2026-11-01T01:30:00", "America/New_York"), "2026-11-01T05:30:00.000Z");
});

test("a time that is skipped moves past the gap", () => {
  assert.equal(convert("2026-03-08T02:30:00", "America/New_York"), "2026-03-08T07:30:00.000Z");
});

test("southern hemisphere changes run the other way", () => {
  assert.equal(convert("2026-10-04T02:30:00", "Australia/Sydney"), "2026-10-03T16:30:00.000Z");
  assert.equal(convert("2026-04-05T02:30:00", "Australia/Sydney"), "2026-04-04T15:30:00.000Z");
});

test("a zero-length reminder gets a minute, because Google rejects empty ranges", () => {
  const at = Date.parse("2026-10-22T15:00:00Z");
  assert.deepEqual(timed(at, at), { allDay: false, start: "2026-10-22T15:00:00.000Z", end: "2026-10-22T15:01:00.000Z" });
});
