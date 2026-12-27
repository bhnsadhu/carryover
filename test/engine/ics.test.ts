import assert from "node:assert/strict";
import { test } from "node:test";
import { readIcs } from "../../src/engine/ics.ts";
import { WINDOW, outlookFeed, vevent } from "../support/engine.ts";

const read = (...events: string[]) => readIcs(outlookFeed(...events), WINDOW, "America/Chicago");
const EASTERN = "TZID=Eastern Standard Time";
const starts = (snapshot: ReturnType<typeof read>) => snapshot.events.map(({ when }) => when.start).sort();

test("converts Outlook's Windows time zones", () => {
  const { events } = read(vevent({ [`DTSTART;${EASTERN}`]: "20261022T090000", [`DTEND;${EASTERN}`]: "20261022T100000" }));
  assert.deepEqual(events[0]!.when, { allDay: false, start: "2026-10-22T13:00:00.000Z", end: "2026-10-22T14:00:00.000Z" });
});

test("a weekly 9:00 stays at 9:00 when the clocks change", () => {
  const snapshot = read(vevent({ [`DTSTART;${EASTERN}`]: "20261021T090000", [`DTEND;${EASTERN}`]: "20261021T100000", RRULE: "FREQ=WEEKLY;COUNT=3;BYDAY=WE" }));
  assert.deepEqual(starts(snapshot), ["2026-10-21T13:00:00.000Z", "2026-10-28T13:00:00.000Z", "2026-11-04T14:00:00.000Z"]);
});

test("drops cancelled dates and moves rescheduled ones", () => {
  const series = { [`DTSTART;${EASTERN}`]: "20261021T090000", [`DTEND;${EASTERN}`]: "20261021T100000", RRULE: "FREQ=WEEKLY;COUNT=4;BYDAY=WE", [`EXDATE;${EASTERN}`]: "20261028T090000" };
  const moved = { [`RECURRENCE-ID;${EASTERN}`]: "20261104T090000", [`DTSTART;${EASTERN}`]: "20261105T143000", [`DTEND;${EASTERN}`]: "20261105T153000", SUMMARY: "Seminar (moved)" };
  const snapshot = read(vevent(series), vevent(moved));
  assert.deepEqual(starts(snapshot), ["2026-10-21T13:00:00.000Z", "2026-11-05T19:30:00.000Z", "2026-11-11T14:00:00.000Z"]);
  const exception = snapshot.events.find(({ title }) => title === "Seminar (moved)")!;
  assert.equal(exception.occurrence, "2026-11-04T14:00:00.000Z", "identity stays with the original slot");
});

test("reads one date of a series you were invited to on its own", () => {
  const snapshot = read(vevent({ [`RECURRENCE-ID;${EASTERN}`]: "20261104T090000", [`DTSTART;${EASTERN}`]: "20261104T090000", [`DTEND;${EASTERN}`]: "20261104T100000" }));
  assert.deepEqual(starts(snapshot), ["2026-11-04T14:00:00.000Z"]);
});

test("reads both ways Outlook writes all-day events", () => {
  const { events } = read(
    vevent({ UID: "a", "DTSTART;VALUE=DATE": "20261126", "DTEND;VALUE=DATE": "20261128" }),
    vevent({ UID: "b", [`DTSTART;${EASTERN}`]: "20261126T000000", [`DTEND;${EASTERN}`]: "20261127T000000", "X-MICROSOFT-CDO-ALLDAYEVENT": "TRUE" }),
  );
  assert.deepEqual(events.map(({ when }) => when), [
    { allDay: true, start: "2026-11-26", end: "2026-11-28" },
    { allDay: true, start: "2026-11-26", end: "2026-11-27" },
  ]);
});

test("a repeating all-day event stays on its dates", () => {
  const snapshot = read(vevent({ "DTSTART;VALUE=DATE": "20201225", "DTEND;VALUE=DATE": "20201226", RRULE: "FREQ=YEARLY" }));
  assert.deepEqual(starts(snapshot), ["2026-12-25"]);
});

test("spots cancellations written either way", () => {
  const { events } = read(
    vevent({ UID: "a", STATUS: "CANCELLED", DTSTART: "20261022T150000Z", DTEND: "20261022T160000Z" }),
    vevent({ UID: "b", SUMMARY: "Canceled: Seminar", "X-MICROSOFT-CDO-BUSYSTATUS": "FREE", DTSTART: "20261022T150000Z", DTEND: "20261022T160000Z" }),
    vevent({ UID: "c", SUMMARY: "Canceled: how the show ended", DTSTART: "20261022T150000Z", DTEND: "20261022T160000Z" }),
  );
  assert.deepEqual(events.map(({ status }) => status), ["cancelled", "cancelled", "live"]);
  assert.deepEqual(events.slice(1).map(({ title }) => title), ["Seminar", "Canceled: how the show ended"]);
});

test("reports an unknown time zone instead of guessing the hour", () => {
  const { events, unreadable } = read(vevent({ "DTSTART;TZID=Custom Zone 7": "20261022T090000", "DTEND;TZID=Custom Zone 7": "20261022T100000" }));
  assert.equal(events.length, 0);
  assert.match(unreadable[0]!.reason, /Custom Zone 7/);
});

test("one bad event does not take the others down", () => {
  const { events, unreadable } = read(vevent({ UID: "bad" }), vevent({ UID: "good", DTSTART: "20261022T150000Z", DTEND: "20261022T160000Z" }));
  assert.equal(events.length, 1);
  assert.equal(unreadable.length, 1);
});

test("times without a zone use yours", () => {
  const { events } = read(vevent({ DTSTART: "20261022T090000", DTEND: "20261022T100000" }));
  assert.equal(events[0]!.when.start, "2026-10-22T14:00:00.000Z");
});

test("refuses a calendar that was cut off, which would look like mass deletion", () => {
  const feed = outlookFeed(vevent({ DTSTART: "20261022T150000Z", DTEND: "20261022T160000Z" }));
  assert.throws(() => readIcs(feed.slice(0, -40), WINDOW, "UTC"), /incomplete/);
  assert.throws(() => readIcs("<html>Sign in</html>", WINDOW, "UTC"), /did not return a calendar/);
});

test("a rule that never ends is cut off at the window", () => {
  const { events } = read(vevent({ DTSTART: "20100104T150000Z", DTEND: "20100104T151500Z", RRULE: "FREQ=DAILY" }));
  assert.equal(events.length, 373);
});

test("a rule built to loop forever is refused", () => {
  const { unreadable } = read(vevent({ DTSTART: "20200101T000000Z", DTEND: "20200101T000001Z", RRULE: "FREQ=SECONDLY" }));
  assert.equal(unreadable.length, 1);
});

test("two entries sharing one id are both kept", () => {
  const { events } = read(
    vevent({ DTSTART: "20261022T150000Z", DTEND: "20261022T160000Z", STATUS: "CANCELLED" }),
    vevent({ DTSTART: "20261023T150000Z", DTEND: "20261023T160000Z" }),
  );
  assert.deepEqual(events.map(({ status }) => status).sort(), ["cancelled", "live"]);
});
