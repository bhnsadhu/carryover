import assert from "node:assert/strict";
import { test } from "node:test";
import { readGraphEvent } from "../../src/engine/graph.ts";
import type { SourceEvent } from "../../src/engine/types.ts";
import { graphEvent } from "../support/engine.ts";

const read = (over: Parameters<typeof graphEvent>[0]) => readGraphEvent(graphEvent(over)) as SourceEvent;

test("reads a plain meeting", () => {
  const event = read({});
  assert.equal(event.title, "Design review");
  assert.deepEqual(event.when, { allDay: false, start: "2026-10-22T15:00:00.000Z", end: "2026-10-22T16:00:00.000Z" });
  assert.equal(event.status, "live");
  assert.equal(event.reminder, 15);
  assert.deepEqual(event.people, ["priya@example.com", "sam@school.example"]);
});

test("keeps all-day events as dates, so no time zone can shift them", () => {
  const event = read({
    isAllDay: true,
    start: { dateTime: "2026-11-26T00:00:00.0000000", timeZone: "UTC" },
    end: { dateTime: "2026-11-28T00:00:00.0000000", timeZone: "UTC" },
  });
  assert.deepEqual(event.when, { allDay: true, start: "2026-11-26", end: "2026-11-28" });
});

test("refuses to guess when Outlook answers in an unexpected time zone", () => {
  const result = readGraphEvent(graphEvent({ start: { dateTime: "2026-10-22T09:00:00", timeZone: "Pacific Standard Time" } }));
  assert.ok("reason" in result);
});

test("marks cancelled and declined meetings, which Outlook keeps on the calendar", () => {
  const calledOff = read({ isCancelled: true, subject: "Canceled: Seminar" });
  assert.deepEqual([calledOff.status, calledOff.title], ["cancelled", "Seminar"]);
  assert.equal(read({ responseStatus: { response: "declined" } }).status, "declined");
});

test("shows unanswered invites as tentative", () => {
  const event = read({ responseStatus: { response: "notResponded" }, showAs: "tentative" });
  assert.equal(event.unanswered, true);
  assert.equal(event.tentative, true);
});

test("one date of a series keeps its identity after it is moved", () => {
  const slot = "2026-10-27T14:00:00Z";
  const before = read({ id: "occ-a", type: "occurrence", seriesMasterId: "series-9", originalStart: slot });
  const after = read({ id: "occ-b", type: "exception", seriesMasterId: "series-9", originalStart: slot, start: { dateTime: "2026-10-28T18:00:00", timeZone: "UTC" }, end: { dateTime: "2026-10-28T19:00:00", timeZone: "UTC" } });
  assert.deepEqual([before.group, before.occurrence], [after.group, after.occurrence]);
});

test("free and working elsewhere leave the time open", () => {
  assert.equal(read({ showAs: "free" }).busy, false);
  assert.equal(read({ showAs: "workingElsewhere" }).busy, false);
  assert.equal(read({ showAs: "oof" }).busy, true);
});

test("does not list you as the sender of your own events", () => {
  assert.equal(read({ isOrganizer: true }).organizer, null);
});
