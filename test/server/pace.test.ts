import assert from "node:assert/strict";
import { afterEach, beforeEach, mock, test } from "node:test";
import { Pace } from "../../src/server/pace.ts";

const SECOND = 1_000;
const REPLY_TIME = 50;

beforeEach(() => mock.timers.enable({ apis: ["Date", "setTimeout"], now: 0 }));
afterEach(() => mock.timers.reset());

/** Sends `count` requests the way a sync does, four at a time, and says when each one left. */
async function send(pace: Pace, count: number): Promise<number[]> {
  const left: number[] = [];
  let started = 0;
  const worker = async () => {
    while (started++ < count) {
      await pace.wait();
      left.push(Date.now());
      await new Promise((resolve) => setTimeout(resolve, REPLY_TIME));
    }
  };
  let isDone = false;
  void Promise.all([worker(), worker(), worker(), worker()]).then(() => (isDone = true));
  while (!isDone) {
    await new Promise((resolve) => setImmediate(resolve));
    mock.timers.tick(REPLY_TIME / 2);
  }
  return left;
}

const busiestMinute = (left: number[]) => Math.max(...left.map((from) => left.filter((at) => at >= from && at < from + 60 * SECOND).length));

test("a first copy of 1,000 events never comes near Google's 600 requests a minute", async () => {
  const left = await send(new Pace(), 1_000);
  assert.ok(busiestMinute(left) <= 540, `${busiestMinute(left)} in one minute`);
  assert.ok(left[299]! < 5 * SECOND, "an ordinary calendar isn't held up at all");
  assert.ok(left.at(-1)! < 200 * SECOND, "and a big one still fits into one run");
});

test("waiting around first doesn't save up more than that", async () => {
  const pace = new Pace();
  mock.timers.tick(3_600 * SECOND);
  assert.ok(busiestMinute(await send(pace, 700)) <= 540);
});

test("goes slowly from the moment Google asks for it", async () => {
  const pace = new Pace();
  await send(pace, 20);
  pace.slowDown();
  assert.ok(busiestMinute(await send(pace, 300)) <= 4 * 60 + 1);
});
