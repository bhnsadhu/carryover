import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import { DAY, MINUTE } from "../../src/engine/time.ts";
import { changeSettings, checkNow, connectLink, deleteAccount, disconnect, endSession, ownSource, pause, resume, sessionUser, signIn, startSession } from "../../src/server/accounts.ts";
import { loadConfig } from "../../src/server/config.ts";
import { Vault } from "../../src/server/crypto.ts";
import { UserError } from "../../src/server/errors.ts";
import { cleanLink } from "../../src/server/link.ts";
import { getSource, getUser, listActivity, listSources } from "../../src/server/store.ts";
import { nextWakingMoment, syncSource } from "../../src/server/sync.ts";
import { type World, connect, createWorld, invite, signInWithGoogle, silenceExpectedErrors } from "../support/server.ts";

silenceExpectedErrors();
const code = (expected: string) => (error: unknown) => error instanceof UserError && error.code === expected;

describe("accounts", () => {
  let world: World;
  afterEach(() => world.close());
  beforeEach(async () => {
    world = await createWorld();
    invite(world, "m1", 1, { subject: "Secret plan" });
    invite(world, "m2", 2);
  });

  test("explains when the calendar box was left unchecked", async () => {
    await assert.rejects(signInWithGoogle(world.ctx, world.outside, { sub: "g2", email: "new@gmail.com" }, "openid email"), code("calendar_box"));
  });

  test("signing in again keeps the account, and keeps lasting access when Google doesn't resend it", async () => {
    const profile = { sub: "google-1", email: "sam@example.com", workspaceDomain: null };
    const tokens = { accessToken: "a", expiresAt: world.ctx.now() + 1000, refreshToken: null, scopes: ["https://www.googleapis.com/auth/calendar.app.created"], idToken: null };
    assert.equal(await signIn(world.ctx, { tokens, profile }, null), world.user.id);
    const user = (await getUser(world.ctx, world.user.id))!;
    assert.equal(user.refreshToken, world.user.refreshToken);
    assert.equal(user.timeZone, "America/Chicago");
    assert.equal(await signIn(world.ctx, { tokens, profile: { ...profile, sub: "someone-new" } }, null), null, "a new person must grant lasting access");
  });

  test("stops taking new accounts when full, but lets existing ones in", async () => {
    await signInWithGoogle(world.ctx, world.outside, { sub: "g2", email: "two@gmail.com" });
    await signInWithGoogle(world.ctx, world.outside, { sub: "g3", email: "three@gmail.com" });
    await assert.rejects(signInWithGoogle(world.ctx, world.outside, { sub: "g4", email: "four@gmail.com" }), code("full"));
    assert.equal(world.outside.requests.at(-1)!.path, "/google/revoke", "access that won't be used is handed back");
    assert.equal((await signInWithGoogle(world.ctx, world.outside)).id, world.user.id);
  });

  test("sessions work, expire and end", async () => {
    const { token } = await startSession(world.ctx, world.user.id);
    assert.equal((await sessionUser(world.ctx, token))?.id, world.user.id);
    assert.equal(await sessionUser(world.ctx, "guess"), null);
    await endSession(world.ctx, token);
    assert.equal(await sessionUser(world.ctx, token), null);
    const second = await startSession(world.ctx, world.user.id);
    world.later(61 * DAY);
    assert.equal(await sessionUser(world.ctx, second.token), null);
  });

  test("nobody can reach someone else's calendar", async () => {
    const id = await connect(world, "link");
    const stranger = await signInWithGoogle(world.ctx, world.outside, { sub: "g2", email: "two@gmail.com" });
    await assert.rejects(ownSource(world.ctx, stranger, id), code("not_found"));
    await assert.rejects(ownSource(world.ctx, stranger, "' or 1=1"), code("not_found"));
    const { sourceId } = await connectLink(world.ctx, stranger, world.outside.link.replace("xyz", "other"), id);
    assert.notEqual(sourceId, id, "a replacement link can't take over another person's connection");
  });

  test("previews a link before the first sync, and spots availability-only calendars", async () => {
    const preview = await connectLink(world.ctx, world.user, world.outside.link);
    assert.deepEqual([preview.upcoming, preview.next?.title, preview.availabilityOnly], [2, "Secret plan", false]);
    for (const id of ["m1", "m2", "m3"]) invite(world, id, 3, { subject: "Busy" });
    assert.equal((await connectLink(world.ctx, world.user, world.outside.link)).availabilityOnly, true);
    assert.equal((await listSources(world.ctx, world.user.id)).length, 1, "adding the same link twice changes nothing");
  });

  test("says what is wrong with a bad link", async () => {
    world.outside.feed = "<html>Sign in</html>";
    await assert.rejects(connectLink(world.ctx, world.user, world.outside.link), code("link_broken"));
    world.outside.fail(/GET \/owa/, 503);
    await assert.rejects(connectLink(world.ctx, world.user, world.outside.link), code("link_unreachable"));
  });

  test("pausing stops syncing, resuming catches up", async () => {
    const id = await connect(world, "link");
    await syncSource(world.ctx, id);
    await pause(world.ctx, (await getSource(world.ctx, id))!);
    invite(world, "m3", 3);
    assert.equal(await syncSource(world.ctx, id), "stopped");
    await resume(world.ctx, (await getSource(world.ctx, id))!);
    assert.equal(await syncSource(world.ctx, id), "synced");
    assert.equal(world.outside.copies().length, 3);
  });

  test("Check now looks at Google too, and a double press is one check", async () => {
    const id = await connect(world, "link");
    await syncSource(world.ctx, id);
    assert.deepEqual(await checkNow(world.ctx, world.user), [], "it was only just checked");
    world.outside.copies()[0]!.status = "cancelled";
    world.later(MINUTE);
    assert.deepEqual(await checkNow(world.ctx, world.user), [id]);
    assert.equal(await syncSource(world.ctx, id), "synced");
    assert.equal(world.outside.copies().length, 2, "the deleted copy is back without waiting a day");

    world.outside.calendars.clear();
    world.later(MINUTE);
    await checkNow(world.ctx, world.user);
    assert.equal(await syncSource(world.ctx, id), "stopped");
    assert.equal((await getSource(world.ctx, id))!.state, "calendar_missing");
    world.later(MINUTE);
    assert.deepEqual(await checkNow(world.ctx, world.user), [], "it waits to be told what to do");
  });

  test("a new reminder time reaches the copies that are already there", async () => {
    const id = await connect(world, "link");
    await syncSource(world.ctx, id);
    await changeSettings(world.ctx, (await getSource(world.ctx, id))!, { skipDuplicates: true, fallbackReminder: 30 });
    assert.equal(await syncSource(world.ctx, id), "synced");
    assert.deepEqual(world.outside.copies()[0]!.reminders, { useDefault: false, overrides: [{ method: "popup", minutes: 30 }] });
  });

  test("a setting that touches everything is one line in the list of changes", async () => {
    for (let day = 3; day < 11; day++) invite(world, `m${day}`, day);
    const id = await connect(world, "link");
    await syncSource(world.ctx, id);
    await changeSettings(world.ctx, (await getSource(world.ctx, id))!, { skipDuplicates: true, fallbackReminder: 30 });
    await syncSource(world.ctx, id);
    const lines = await listActivity(world.ctx, world.user.id, 50);
    assert.deepEqual(lines.map(({ kind, count }) => [kind, count]), [["refreshed", 10], ["first", 10]]);
  });

  test("invites that also went to your Google address are skipped until you turn that off", async () => {
    invite(world, "m3", 3, { attendees: [{ emailAddress: { address: "Sam@Example.com" } }] });
    const id = await connect(world, "microsoft");
    await syncSource(world.ctx, id);
    assert.equal(world.outside.copies().length, 2);
    assert.equal((await getSource(world.ctx, id))!.duplicates, 1);
    await changeSettings(world.ctx, (await getSource(world.ctx, id))!, { skipDuplicates: false, fallbackReminder: 10 });
    await syncSource(world.ctx, id);
    assert.equal(world.outside.copies().length, 3);
  });

  test("disconnecting removes the calendar only if you ask", async () => {
    const id = await connect(world, "link");
    await syncSource(world.ctx, id);
    const source = (await getSource(world.ctx, id))!;
    await disconnect(world.ctx, world.user, source, { deleteCalendar: false });
    assert.equal(world.outside.calendars.size, 1);
    const again = await connect(world, "link");
    await syncSource(world.ctx, again);
    await disconnect(world.ctx, world.user, (await getSource(world.ctx, again))!, { deleteCalendar: true });
    assert.equal(world.outside.calendars.size, 1, "only its own calendar went");
  });

  test("admits it when Google won't delete the calendar", async () => {
    const id = await connect(world, "link");
    await syncSource(world.ctx, id);
    world.outside.fail(/DELETE \/google/, 503, {}, { times: 99 });
    assert.equal(await disconnect(world.ctx, world.user, (await getSource(world.ctx, id))!, { deleteCalendar: true }), false);
    assert.equal((await listSources(world.ctx, world.user.id)).length, 0, "syncing stops all the same");

    await syncSource(world.ctx, await connect(world, "link"));
    assert.equal(await deleteAccount(world.ctx, world.user, { deleteCalendars: true }), false);
    assert.equal(await getUser(world.ctx, world.user.id), null);
  });

  test("deleting the account leaves nothing behind", async () => {
    await syncSource(world.ctx, await connect(world, "link"));
    await startSession(world.ctx, world.user.id);
    assert.equal(await deleteAccount(world.ctx, world.user, { deleteCalendars: true }), true);
    for (const table of ["users", "sources", "links", "activity", "sessions"]) {
      assert.equal((await world.db.query(`select 1 from ${table}`)).length, 0, table);
    }
    assert.equal(world.outside.calendars.size, 0);
  });

  test("the database never holds readable tokens, links or titles", async () => {
    for (const kind of ["link", "microsoft"] as const) await syncSource(world.ctx, await connect(world, kind));
    invite(world, "m1", 4, { subject: "Secret plan" });
    for (const { id } of await listSources(world.ctx, world.user.id)) await syncSource(world.ctx, id);
    let dump = "";
    for (const table of ["users", "sources", "links", "activity", "sessions"]) dump += JSON.stringify(await world.db.query(`select * from ${table}`));
    for (const secret of ["google-access", "google-refresh", "microsoft-access", "microsoft-refresh", "/owa/calendar", "Secret plan"]) {
      assert.equal(dump.includes(secret), false, secret);
    }
  });
});

test("accepts links the way people paste them, and nothing outside Outlook", () => {
  const good = "https://outlook.office365.com/owa/calendar/abc@school.example/xyz/calendar.ics";
  for (const typed of [good, `  <${good}> `, good.replace("https", "webcal"), good.replace("https", "http"), good.replace(".ics", ".html")]) assert.equal(cleanLink(typed), good);
  const bad = {
    not_a_link: ["", "hello"],
    not_ics: ["https://outlook.office.com/calendar/view/week"],
    not_outlook: [
      "https://evil.example/calendar.ics",
      "https://outlook.office365.com.evil.example/calendar.ics",
      "https://outlook.office365.com@evil.example/calendar.ics",
      "http://outlook.office365.com:8080/calendar.ics",
      "http://169.254.169.254/latest/calendar.ics",
      "https://outlook.office365.com:8443/calendar.ics",
      "file:///etc/passwd.ics",
    ],
  };
  for (const [reason, links] of Object.entries(bad)) for (const link of links) assert.throws(() => cleanLink(link), code(reason), link);
});

test("a sealed value only opens where it belongs", () => {
  const vault = new Vault("a-secret-that-is-long-enough-to-use-here");
  const sealed = vault.seal("token", "source:1");
  assert.equal(vault.open(sealed, "source:1"), "token");
  assert.throws(() => vault.open(sealed, "source:2"));
  assert.throws(() => new Vault("another-secret-that-is-long-enough-too").open(sealed, "source:1"));
  assert.notEqual(sealed, vault.seal("token", "source:1"));
});

test("stand-in providers can't be switched on for a real site", () => {
  const env = { APP_URL: "https://carryover.example", APP_SECRET: "x".repeat(40), GOOGLE_CLIENT_ID: "a", GOOGLE_CLIENT_SECRET: "b" };
  assert.equal(loadConfig(env).microsoft, null);
  assert.equal(loadConfig({ ...env, MAX_ACCOUNTS: "" }).maxAccounts, 50, "a blank line in .env means the default");
  assert.throws(() => loadConfig({ ...env, STAND_IN_PROVIDERS: "http://localhost:4010" }), /localhost/);
  assert.throws(() => loadConfig({ ...env, APP_SECRET: "short" }), /32 characters/);
  assert.throws(() => loadConfig({}), /APP_URL, APP_SECRET, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET/);
});

test("warnings wait for morning", () => {
  const at = (iso: string) => new Date(nextWakingMoment(Date.parse(iso), "America/Chicago")).toISOString();
  assert.equal(at("2026-10-22T18:02:00Z"), "2026-10-22T18:15:00.000Z");
  assert.equal(at("2026-10-22T07:00:00Z"), "2026-10-22T14:00:00.000Z");
});
