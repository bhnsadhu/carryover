import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";

export interface Db {
  query<Row = Record<string, unknown>>(text: string, params?: unknown[]): Promise<Row[]>;
  /** Runs several statements at once, with no parameters. Only used by migrations. */
  script(text: string): Promise<void>;
  close(): Promise<void>;
}

export async function connect(url: string): Promise<Db> {
  if (url.startsWith("pglite:")) return connectLocal(url.slice("pglite:".length));
  const { default: pg } = await import("pg");
  const { attachDatabasePool } = await import("@vercel/functions");
  const pool = new pg.Pool({ connectionString: url, max: 5, idleTimeoutMillis: 5_000 });
  pool.on("error", (error) => console.error("Database connection dropped:", error.message));
  attachDatabasePool(pool);
  return {
    query: async <Row>(text: string, params?: unknown[]) => (await pool.query(text, params)).rows as Row[],
    script: async (text) => void (await pool.query(text)),
    close: () => pool.end(),
  };
}

/** An in-process Postgres for tests and for trying Carryover without a database. */
export async function connectLocal(directory = ""): Promise<Db> {
  const { PGlite } = await import("@electric-sql/pglite");
  const lite = directory ? new PGlite(directory) : new PGlite();
  await lite.waitReady;
  return {
    query: async <Row>(text: string, params?: unknown[]) => (await lite.query<Row>(text, params)).rows,
    script: async (text) => void (await lite.exec(text)),
    close: () => lite.close(),
  };
}

export async function migrate(db: Db, directory = join(process.cwd(), "db/migrations")): Promise<string[]> {
  await db.script("create table if not exists migrations (name text primary key, applied_at timestamptz not null default now())");
  const applied = new Set((await db.query<{ name: string }>("select name from migrations")).map(({ name }) => name));
  const pending = (await readdir(directory)).filter((name) => name.endsWith(".sql") && !applied.has(name)).sort();
  for (const name of pending) {
    const sql = await readFile(join(directory, name), "utf8");
    // One transaction per file, so a failed migration leaves nothing behind.
    await db.script(`begin;\n${sql}\ninsert into migrations (name) values ('${name.replaceAll("'", "''")}');\ncommit;`);
  }
  return pending;
}
