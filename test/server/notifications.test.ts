import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, test } from "node:test";
import { DAY, MINUTE } from "../../src/engine/time.ts";
import { receiveNotification } from "../../src/server/notify.ts";
import { getSource } from "../../src/server/store.ts";
import { clientState, notifyPath } from "../../src/server/subscription.ts";
import { sweep } from "../../src/server/sweep.ts";
import { syncSource } from "../../src/server/sync.ts";
import { type World, actual, connect, createWorld, expected, invite, silenceExpectedErrors } from "../support/server.ts";

silenceExpectedErrors();

describe("change notifications", () => {
  let world: World;
  let id: string;
  let app: ReturnType<typeof createServer>;

  beforeEach(async () => {
    // Stands in for the web route: answers the handshake and passes messages on.
    app = createServer((request, response) => {
      const url = new URL(request.url!, "http://app");
      if (url.searchParams.has("validationToken")) return void response.end(url.searchParams.get("validationToken"));
      let raw = "";
      request.on("data", (chunk) => (raw += chunk)).on("end", () => {
        void receiveNotification(world.ctx, url.pathname.split("/").at(-1)!, JSON.parse(raw)).then((source) => {
          response.writeHead(source ? 202 : 404).end();
        });
      });
    });
    await new Promise<void>((resolve) => app.listen(0, "127.0.0.1", resolve));
    world = await createWorld({ appUrl: `http://localhost:${(app.address() as AddressInfo).port}` });
    invite(world, "m1", 1);
    id = await connect(world, "microsoft");
    await syncSource(world.ctx, id);
  });
  afterEach(async () => {
    app.closeAllConnections();
    app.close();
    await world.close();
  });

  const subscription = () => [...world.outside.subscriptions.values()][0]!;

  test("Microsoft is asked to report changes, and checks fall back to a slow safety net", async () => {
    assert.equal(world.outside.subscriptions.size, 1);
    const source = (await getSource(world.ctx, id))!;
    assert.ok(source.nextCheckAt.getTime() - world.ctx.now() > 5 * 60 * MINUTE);
  });

  test("a change is picked up from the notification alone", async () => {
    invite(world, "m2", 2);
    assert.deepEqual(await world.outside.notify(), [202]);
    assert.deepEqual(await sweep(world.ctx), { synced: 1 }, "recorded, so even the scheduled check would find it");
    assert.deepEqual(actual(world), expected(world));
  });

  test("a change that lands in the middle of a sync is not missed", async () => {
    invite(world, "m2", 2);
    await world.outside.notify();
    const real = globalThis.fetch;
    let late = false;
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const response = await real(input, init);
      if (!late && String(input).includes("calendarView")) {
        late = true;
        invite(world, "m3", 3);
        await receiveNotification(world.ctx, notifyPath(world.ctx, id).split("/").at(-1)!, { value: [{ clientState: clientState(world.ctx, id) }] });
      }
      return response;
    }) as typeof fetch;
    try {
      assert.equal(await syncSource(world.ctx, id), "synced");
    } finally {
      globalThis.fetch = real;
    }
    assert.deepEqual(actual(world), expected(world));
  });

  test("forged messages are ignored", async () => {
    const token = notifyPath(world.ctx, id).split("/").at(-1)!;
    const good = { value: [{ clientState: clientState(world.ctx, id) }] };
    assert.equal(await receiveNotification(world.ctx, token, good), id);
    assert.equal(await receiveNotification(world.ctx, `${id}.forged`, good), null);
    assert.equal(await receiveNotification(world.ctx, token.replace(id, crypto.randomUUID()), good), null);
    for (const bad of [null, {}, { value: "x" }, { value: [null] }, { value: [{ clientState: "guess" }] }]) {
      assert.equal(await receiveNotification(world.ctx, token, bad), null);
    }
  });

  test("the subscription is renewed before it runs out, with nobody around", async () => {
    const before = subscription().expiresAt;
    for (let day = 0; day < 30; day++) {
      world.later(DAY);
      await sweep(world.ctx);
      assert.ok(Date.parse(subscription().expiresAt) > world.ctx.now() + 2 * DAY, `day ${day}`);
    }
    assert.ok(subscription().expiresAt > before);
    assert.equal(world.outside.subscriptions.size, 1);
  });

  test("a subscription Microsoft drops is replaced", async () => {
    await world.outside.notify({ lifecycleEvent: "subscriptionRemoved" });
    world.outside.subscriptions.clear();
    await syncSource(world.ctx, id);
    assert.equal(world.outside.subscriptions.size, 1);
  });

  test("a request to confirm access renews the subscription", async () => {
    const before = subscription().expiresAt;
    world.later(MINUTE);
    await world.outside.notify({ lifecycleEvent: "reauthorizationRequired" });
    await syncSource(world.ctx, id);
    assert.ok(subscription().expiresAt > before);
  });

  test("polls instead when notifications can't be set up", async () => {
    world.outside.subscriptions.clear();
    await world.db.query("update sources set subscription_id = null, subscription_expires_at = null");
    world.outside.fail(/POST \/graph\/v1\.0\/subscriptions/, 400, { error: { code: "ValidationError", message: "no" } }, { times: 9 });
    invite(world, "m2", 2);
    assert.equal(await syncSource(world.ctx, id), "synced");
    const source = (await getSource(world.ctx, id))!;
    assert.ok(source.nextCheckAt.getTime() - world.ctx.now() <= 15 * MINUTE);
  });
});
