import assert from "node:assert/strict";
import { test } from "node:test";
import { looksTheSame, toGoogleEvent } from "../../src/engine/google.ts";
import type { SourceEvent } from "../../src/engine/types.ts";
import { sourceEvent } from "../support/engine.ts";

const map = (over: Partial<SourceEvent>, fallbackReminder: number | null = 10) => toGoogleEvent(sourceEvent(over), { tag: "source-1", fallbackReminder });

test("never adds guests, because Google would email them", () => {
  const body = map({ people: ["priya@example.com"], organizer: { name: "Priya Shah", email: "priya@example.com" } });
  assert.equal("attendees" in body, false);
  assert.match(body.description, /From Priya Shah \(priya@example\.com\)/);
});

test("puts the join link where phones make it tappable", () => {
  const joinUrl = "https://teams.microsoft.com/l/meetup-join/19%3ameeting";
  assert.equal(map({ location: "Microsoft Teams Meeting", joinUrl }).location, joinUrl);
  assert.equal(map({ location: null, notes: `Join here <${joinUrl}> now` }).location, joinUrl);
  const room = map({ location: "Room 4", joinUrl });
  assert.equal(room.location, "Room 4");
  assert.ok(room.description.includes(joinUrl));
});

test("keeps text that Google would otherwise swallow as HTML", () => {
  const { description } = map({ notes: "Agenda <https://example.com/a?b=1>\nAsk <Priya> or <priya@example.com>, budget < 5" });
  assert.match(description, /Agenda {2}https:\/\/example\.com\/a\?b=1/);
  assert.match(description, /&lt;Priya>/);
  assert.match(description, /\(priya@example\.com\)/);
  assert.match(description, /budget < 5/);
});

test("stays under Google's description limit", () => {
  assert.ok(map({ notes: "x".repeat(40_000) }).description.length < 8_192);
});

test("carries reminders over, with a fallback when the route can't see them", () => {
  assert.deepEqual(map({ reminder: 30 }).reminders.overrides, [{ method: "popup", minutes: 30 }]);
  assert.deepEqual(map({ reminder: "none" }).reminders.overrides, []);
  assert.deepEqual(map({ reminder: "unspecified" }).reminders.overrides, [{ method: "popup", minutes: 10 }]);
  assert.deepEqual(map({ reminder: "unspecified" }, null).reminders.overrides, []);
  const allDay = { allDay: true, start: "2026-11-26", end: "2026-11-27" } as const;
  assert.deepEqual(map({ reminder: "unspecified", when: allDay }).reminders.overrides, []);
});

test("a timed event can turn into an all-day one", () => {
  const body = map({ when: { allDay: true, start: "2026-11-26", end: "2026-11-27" } });
  assert.deepEqual(body.start, { date: "2026-11-26", dateTime: null });
});

test("private stays private, free stays free", () => {
  const body = map({ isPrivate: true, busy: false });
  assert.deepEqual([body.visibility, body.transparency], ["private", "transparent"]);
});

test("notices when someone edits a copy, but not when Google reformats a time", () => {
  const body = map({});
  const onGoogle = { summary: "Design review", location: "Room 4", start: { dateTime: "2026-10-22T10:00:00-05:00" }, end: { dateTime: "2026-10-22T11:00:00-05:00" } };
  assert.equal(looksTheSame(body, onGoogle), true);
  assert.equal(looksTheSame(body, { ...onGoogle, summary: "Renamed" }), false);
  assert.equal(looksTheSame({ ...body, location: "Room 4 \n Main  Hall" }, { ...onGoogle, location: "Room 4 Main Hall" }), true, "Google may tidy up spaces");
  assert.equal(looksTheSame(body, { ...onGoogle, start: { dateTime: "2026-10-22T09:00:00-05:00" } }), false);
});
