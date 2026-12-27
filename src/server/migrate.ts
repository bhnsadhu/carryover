import { readFile, readdir } from "node:fs/promises";
import type { Db } from "./db.ts";

const MIGRATIONS = new URL("../../db/migrations/", import.meta.url);

/** Runs before each deploy, never while serving a page. */
export async function migrate(db: Db): Promise<string[]> {
  await db.script("create table if not exists migrations (name text primary key, applied_at timestamptz not null default now())");
  const applied = new Set((await db.query<{ name: string }>("select name from migrations")).map(({ name }) => name));
  const pending = (await readdir(MIGRATIONS)).filter((name) => name.endsWith(".sql") && !applied.has(name)).sort();
  for (const name of pending) {
    const sql = await readFile(new URL(name, MIGRATIONS), "utf8");
    // One transaction per file, so a failed migration leaves nothing behind.
    await db.script(`begin;\n${sql}\ninsert into migrations (name) values ('${name.replaceAll("'", "''")}');\ncommit;`);
  }
  return pending;
}
