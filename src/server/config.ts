export interface OAuthClient {
  id: string;
  secret: string;
}

export interface Endpoints {
  googleAuth: string;
  googleToken: string;
  googleRevoke: string;
  googleCalendar: string;
  microsoftAuth: string;
  microsoftToken: string;
  graph: string;
}

export interface Config {
  appUrl: string;
  secret: string;
  google: OAuthClient;
  /** Null hides the Microsoft route, so Carryover can run on calendar links alone. */
  microsoft: OAuthClient | null;
  endpoints: Endpoints;
  /** Extra link hosts, only ever set for the local stand-in providers. */
  extraLinkHosts: string[];
  maxAccounts: number;
}

const LIVE: Endpoints = {
  googleAuth: "https://accounts.google.com/o/oauth2/v2/auth",
  googleToken: "https://oauth2.googleapis.com/token",
  googleRevoke: "https://oauth2.googleapis.com/revoke",
  googleCalendar: "https://www.googleapis.com/calendar/v3",
  microsoftAuth: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
  microsoftToken: "https://login.microsoftonline.com/common/oauth2/v2.0/token",
  graph: "https://graph.microsoft.com/v1.0",
};

export function standInEndpoints(base: string): Endpoints {
  return {
    googleAuth: `${base}/google/auth`,
    googleToken: `${base}/google/token`,
    googleRevoke: `${base}/google/revoke`,
    googleCalendar: `${base}/google/calendar/v3`,
    microsoftAuth: `${base}/microsoft/authorize`,
    microsoftToken: `${base}/microsoft/token`,
    graph: `${base}/graph/v1.0`,
  };
}

const isLocal = (url: string) => ["localhost", "127.0.0.1"].includes(new URL(url).hostname);

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const missing: string[] = [];
  const need = (name: string) => {
    const value = env[name]?.trim();
    if (!value) missing.push(name);
    return value ?? "";
  };

  const appUrl = need("APP_URL").replace(/\/+$/, "");
  const secret = need("APP_SECRET");
  const google = { id: need("GOOGLE_CLIENT_ID"), secret: need("GOOGLE_CLIENT_SECRET") };
  if (missing.length) throw new Error(`Missing settings: ${missing.join(", ")}. See .env.example.`);
  if (secret.length < 32) throw new Error("APP_SECRET must be at least 32 characters. Generate one with: openssl rand -base64 48");

  const microsoft = env.MICROSOFT_CLIENT_ID && env.MICROSOFT_CLIENT_SECRET ? { id: env.MICROSOFT_CLIENT_ID, secret: env.MICROSOFT_CLIENT_SECRET } : null;
  const standIns = env.STAND_IN_PROVIDERS;
  // Stand-ins approve any sign-in, so they must never be reachable from a real deployment.
  if (standIns && !(isLocal(appUrl) && isLocal(standIns))) throw new Error("STAND_IN_PROVIDERS only works on localhost.");

  return {
    appUrl,
    secret,
    google,
    microsoft,
    endpoints: standIns ? standInEndpoints(standIns.replace(/\/+$/, "")) : LIVE,
    extraLinkHosts: standIns ? [new URL(standIns).host] : [],
    maxAccounts: Number(env.MAX_ACCOUNTS?.trim() || 50),
  };
}
