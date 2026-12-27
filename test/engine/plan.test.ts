import assert from "node:assert/strict";
import { test } from "node:test";
import { addressForDuplicates, canonicalAddress } from "../../src/engine/plan.ts";
import { DAY } from "../../src/engine/time.ts";
import type { SourceEvent } from "../../src/engine/types.ts";
import { NOW, WINDOW, apply, hash, planFor, sourceEvent } from "../support/engine.ts";

const at = (days: number, hour = 15): SourceEvent["when"] => ({
  allDay: false,
  start: new Date(Date.parse("2026-10-20T00:00:00Z") + days * DAY + hour * 3_600_000).toISOString(),
  end: new Date(Date.parse("2026-10-20T00:00:00Z") + days * DAY + (hour + 1) * 3_600_000).toISOString(),
});
const many = (count: number) => Array.from({ length: count }, (_, i) => sourceEvent({ group: `m${i}`, title: `Meeting ${i}`, when: at(i + 1) }));

test("copies once, then has nothing left to do", () => {
  const first = planFor(many(5));
  assert.equal(first.writes.length, 5);
  const second = planFor(many(5), apply(first));
  assert.deepEqual([second.writes.length, second.removals.length, second.unchanged.length], [0, 0, 5]);
});

test("a moved meeting updates its copy instead of making a new one", () => {
  const links = apply(planFor([sourceEvent()]));
  const { writes, removals } = planFor([sourceEvent({ when: at(5) })], links);
  assert.equal(writes.length, 1);
  assert.equal(writes[0]!.id, links[0]!.id);
  assert.equal(writes[0]!.previous!.start, links[0]!.start);
  assert.equal(removals.length, 0);
});

test("removes cancelled, declined and deleted meetings, and says which was which", () => {
  const events = [sourceEvent({ group: "a" }), sourceEvent({ group: "b" }), sourceEvent({ group: "c" }), ...many(6)];
  const links = apply(planFor(events));
  const { removals } = planFor([sourceEvent({ group: "a", status: "cancelled" }), sourceEvent({ group: "b", status: "declined" }), ...many(6)], links);
  assert.deepEqual(removals.map(({ reason }) => reason).sort(), ["cancelled", "declined", "gone"]);
});

test("never copies a meeting that was already cancelled or declined", () => {
  assert.equal(planFor([sourceEvent({ status: "cancelled" }), sourceEvent({ group: "b", status: "declined" })]).writes.length, 0);
});

test("leaves finished meetings on Google when they age out", () => {
  const links = [{ id: "old", group: "g", hash: "h", start: WINDOW.start - DAY, end: WINDOW.start - 1000 }];
  const { removals, forget } = planFor([], links);
  assert.deepEqual([removals.length, forget], [0, ["old"]]);
});

test("holds back when most meetings vanish at once, then believes it the second time", () => {
  const links = apply(planFor(many(12)));
  const glitch = planFor([], links);
  assert.deepEqual([glitch.removals.length, glitch.held], [0, 12]);
  const confirmed = planFor([], links, { trustMassRemoval: true });
  assert.deepEqual([confirmed.removals.length, confirmed.held], [12, 0]);
});

test("a held disappearance does not delay new meetings or real cancellations", () => {
  const links = apply(planFor(many(12)));
  const { writes, removals, held } = planFor([{ ...many(1)[0]!, status: "cancelled" }, sourceEvent({ group: "new" })], links);
  assert.deepEqual([writes.length, removals.length, held], [1, 1, 11]);
});

test("deleting a meeting or two is not suspicious", () => {
  const links = apply(planFor(many(2)));
  assert.equal(planFor([], links).removals.length, 2);
});

test("keeps the copy of an event that has become unreadable", () => {
  const links = apply(planFor([sourceEvent(), ...many(4)]));
  const { removals } = planFor([], links, { snapshot: { events: many(4), unreadable: [{ group: "meeting-1", title: null, reason: "zone" }] } });
  assert.equal(removals.length, 0);
});

test("skips invites that also went to your Gmail, however it was typed", () => {
  const invite = sourceEvent({ people: ["priya@example.com", "sam.lee+cal@gmail.com"] });
  const { writes, duplicates } = planFor([invite], [], { googleAddress: "samlee@gmail.com" });
  assert.deepEqual([writes.length, duplicates.length], [0, 1]);
});

test("removes the copy if your Gmail is added to the invite later", () => {
  const links = apply(planFor([sourceEvent()], [], { googleAddress: "samlee@gmail.com" }));
  const { removals } = planFor([sourceEvent({ people: ["samlee@gmail.com"] })], links, { googleAddress: "samlee@gmail.com" });
  assert.equal(removals[0]!.reason, "duplicate");
});

test("only checks for duplicates when the Google address has its own inbox", () => {
  const gmail = { email: "sam@gmail.com", workspaceDomain: null };
  const schoolLogin = { email: "sam@school.example", workspaceDomain: null };
  const workspace = { email: "sam@studio.example", workspaceDomain: "studio.example" };
  assert.equal(addressForDuplicates(gmail, "sam@school.example"), "sam@gmail.com");
  assert.equal(addressForDuplicates(workspace, "sam@school.example"), "sam@studio.example");
  assert.equal(addressForDuplicates(schoolLogin, null), null, "a Google login on a school address gets no mail at Google");
  assert.equal(addressForDuplicates({ ...schoolLogin, workspaceDomain: "school.example" }, "s.lee@school.example"), null);
});

test("Gmail spellings of one inbox match, other domains keep their dots", () => {
  assert.equal(canonicalAddress("Sam.Lee+x@googlemail.com"), "samlee@gmail.com");
  assert.equal(canonicalAddress("Sam.Lee+x@studio.example"), "sam.lee@studio.example");
});

test("ids are stable across retries, differ between sources, and fit Google's rules", () => {
  const [a, b] = [planFor([sourceEvent()]), planFor([sourceEvent()])];
  assert.equal(a.writes[0]!.id, b.writes[0]!.id);
  assert.notEqual(a.writes[0]!.id, planFor([sourceEvent()], [], { sourceId: "source-2" }).writes[0]!.id);
  assert.match(a.writes[0]!.id, /^[a-v0-9]{5,1024}$/);
  assert.equal(hash("x").length, 64);
});
