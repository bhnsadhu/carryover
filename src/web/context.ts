import { loadConfig } from "../server/config.ts";
import { type Context, createContext } from "../server/context.ts";
import { type Db, connect } from "../server/db.ts";

/** On `globalThis`, so every route in the process shares one database pool. */
const shared = globalThis as typeof globalThis & { carryoverDb?: Promise<Db> };

/**
 * Not on `globalThis`. Next.js may load a module once per route, and each copy has its own
 * error classes. A context from another copy would throw errors that `instanceof` misses here.
 */
let context: Promise<Context> | null = null;

export function getContext(): Promise<Context> {
  context ??= start().catch((error) => {
    context = null;
    throw error;
  });
  return context;
}

async function start(): Promise<Context> {
  const config = loadConfig();
  if (!process.env.DATABASE_URL) throw new Error("Missing settings: DATABASE_URL. See .env.example.");
  shared.carryoverDb ??= connect(process.env.DATABASE_URL).catch((error) => {
    delete shared.carryoverDb;
    throw error;
  });
  return createContext(await shared.carryoverDb, config);
}

/** False on a deployment whose Google sign-in or database hasn't been set up yet. */
export function isReady(): boolean {
  return ["APP_URL", "APP_SECRET", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "DATABASE_URL"].every((name) => process.env[name]?.trim());
}

/** The Microsoft route is optional, so pages only offer it where it exists. */
export function hasMicrosoft(): boolean {
  return Boolean(process.env.MICROSOFT_CLIENT_ID && process.env.MICROSOFT_CLIENT_SECRET);
}
