import type { Config } from "./config.ts";
import { Vault } from "./crypto.ts";
import type { Db } from "./db.ts";
import { Google } from "./google.ts";
import { Microsoft } from "./microsoft.ts";

/** Everything server code needs from the outside world. Tests swap the clock and the providers. */
export interface Context {
  db: Db;
  config: Config;
  vault: Vault;
  google: Google;
  microsoft: Microsoft | null;
  now: () => number;
}

export function createContext(db: Db, config: Config, now: () => number = Date.now): Context {
  return {
    db,
    config,
    vault: new Vault(config.secret),
    google: new Google(config),
    microsoft: config.microsoft ? new Microsoft(config, config.microsoft) : null,
    now,
  };
}
