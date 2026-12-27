import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdir, rm } from "node:fs/promises";
import { parseArgs } from "node:util";
import { connect } from "../src/server/db.ts";
import { migrate } from "../src/server/migrate.ts";
import { fillCalendar } from "./school-year.ts";
import { StandIns } from "./server.ts";

/**
 * Runs Carryover on this computer with a pretend Google and a pretend Outlook, so the whole
 * thing can be tried without an account anywhere. Everything is thrown away on the next start.
 */
const { values: options } = parseArgs({ options: { port: { type: "string", default: "3000" }, built: { type: "boolean", default: false } } });
const appUrl = `http://localhost:${options.port}`;
const DATA = `.data/trial-${options.port}`;

const outside = new StandIns();
outside.appUrl = appUrl;
const origin = await outside.start(Number(options.port) + 1000);
fillCalendar(outside);

await rm(DATA, { recursive: true, force: true });
await mkdir(DATA, { recursive: true });
const db = await connect(`pglite:${DATA}`);
await migrate(db);
await db.close();

const cronSecret = randomBytes(24).toString("base64url");
const app = spawn("node_modules/.bin/next", [options.built ? "start" : "dev", "--port", options.port], {
  stdio: "inherit",
  env: {
    ...process.env,
    APP_URL: appUrl,
    APP_SECRET: randomBytes(48).toString("base64"),
    DATABASE_URL: `pglite:${DATA}`,
    GOOGLE_CLIENT_ID: "pretend-google",
    GOOGLE_CLIENT_SECRET: "pretend",
    MICROSOFT_CLIENT_ID: "pretend-microsoft",
    MICROSOFT_CLIENT_SECRET: "pretend",
    STAND_IN_PROVIDERS: origin,
    CRON_SECRET: cronSecret,
  },
});

// Stands in for the scheduler, at a pace that is nicer to watch than every 15 minutes.
const schedule = setInterval(() => {
  void fetch(`${appUrl}/api/sweep`, { method: "POST", headers: { authorization: `Bearer ${cronSecret}` } }).catch(() => {});
}, 60_000);

console.log(`\nCarryover:                  ${appUrl}\nPretend Outlook and Google: ${origin}\n`);

let isFinishing = false;
async function finish(): Promise<void> {
  if (isFinishing) return;
  isFinishing = true;
  clearInterval(schedule);
  // An open browser tab keeps talking to the app while that closes, even when a new one has started
  // by then. So this waits until it is really gone, which may take a second at most.
  if (app.exitCode === null && app.signalCode === null) {
    app.kill();
    setTimeout(() => app.kill("SIGKILL"), 1_000);
    await once(app, "exit");
  }
  await outside.stop();
  process.exit();
}
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => void finish());
app.on("exit", () => void finish());
