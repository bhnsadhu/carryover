import type { VisibleEvent } from "../engine/google.ts";
import type { GoogleEventBody } from "../engine/types.ts";
import type { Config } from "./config.ts";
import { CalendarMissing, Disconnected } from "./errors.ts";
import { HttpError, call, isRateLimit } from "./http.ts";
import { type AuthRequest, type TokenResponse, type Tokens, challengeFor, readIdToken, readTokens } from "./oauth.ts";

/**
 * The narrowest calendar permission Google offers that still allows writing. It covers
 * calendars Carryover makes itself, so the main calendar can't be read or changed.
 */
export const CALENDAR_SCOPE = "https://www.googleapis.com/auth/calendar.app.created";

export interface GoogleProfile {
  sub: string;
  email: string;
  workspaceDomain: string | null;
}

export class Google {
  readonly #config: Config;

  constructor(config: Config) {
    this.#config = config;
  }

  get redirectUri(): string {
    return `${this.#config.appUrl}/api/google/callback`;
  }

  authUrl({ state, nonce, verifier }: AuthRequest, options: { askAgain?: boolean; loginHint?: string } = {}): string {
    const url = new URL(this.#config.endpoints.googleAuth);
    url.search = new URLSearchParams({
      client_id: this.#config.google.id,
      redirect_uri: this.redirectUri,
      response_type: "code",
      scope: `openid email ${CALENDAR_SCOPE}`,
      // Offline access is what lets syncing carry on with nobody signed in.
      access_type: "offline",
      prompt: options.askAgain ? "consent" : "select_account",
      state,
      nonce,
      code_challenge: challengeFor(verifier),
      code_challenge_method: "S256",
      ...(options.loginHint ? { login_hint: options.loginHint } : {}),
    }).toString();
    return url.toString();
  }

  async exchange(code: string, { verifier, nonce }: AuthRequest, now: number): Promise<{ tokens: Tokens; profile: GoogleProfile }> {
    const response = await call<TokenResponse>(this.#config.endpoints.googleToken, {
      method: "POST",
      attempts: 1,
      form: { ...this.#client(), grant_type: "authorization_code", code, code_verifier: verifier, redirect_uri: this.redirectUri },
    });
    const tokens = readTokens(response, now);
    const claims = readIdToken(tokens.idToken ?? "", { clientId: this.#config.google.id, nonce, issuer: /^(https:\/\/)?accounts\.google\.com$/, now });
    if (!claims.sub || !claims.email) throw new Error("Google did not say who signed in");
    return { tokens, profile: { sub: claims.sub, email: claims.email, workspaceDomain: claims.hd ?? null } };
  }

  async refresh(refreshToken: string, now: number): Promise<Tokens> {
    try {
      const form = { ...this.#client(), grant_type: "refresh_token", refresh_token: refreshToken };
      return readTokens(await call<TokenResponse>(this.#config.endpoints.googleToken, { method: "POST", form }), now);
    } catch (error) {
      if (error instanceof HttpError && error.code === "invalid_grant") throw new Disconnected("google", "Google access has ended");
      throw error;
    }
  }

  async revoke(token: string): Promise<void> {
    await call(this.#config.endpoints.googleRevoke, { method: "POST", form: { token }, attempts: 2 });
  }

  calendars(accessToken: string): Calendars {
    return new Calendars(this.#config.endpoints.googleCalendar, accessToken);
  }

  #client() {
    return { client_id: this.#config.google.id, client_secret: this.#config.google.secret };
  }
}

export class Calendars {
  readonly #base: string;
  readonly #token: string;
  readonly #pace = new Pace();

  constructor(base: string, token: string) {
    this.#base = base;
    this.#token = token;
  }

  async create(calendar: { summary: string; description: string; timeZone: string }): Promise<string> {
    const { id } = await this.#call<{ id: string }>("/calendars", { method: "POST", json: calendar, attempts: 1 });
    return id;
  }

  async delete(calendarId: string): Promise<void> {
    await this.#call(`/calendars/${encodeURIComponent(calendarId)}`, { method: "DELETE" }).catch(ignoreMissing);
  }

  /** Creates or updates one copy. Safe to repeat, and safe when our records are out of date. */
  async put(calendarId: string, id: string, body: GoogleEventBody, exists: boolean): Promise<void> {
    const events = `/calendars/${encodeURIComponent(calendarId)}/events`;
    if (exists) {
      try {
        // A patch leaves colours and anything else you set by hand alone.
        await this.#call(`${events}/${id}`, { method: "PATCH", json: body });
        return;
      } catch (error) {
        if (!isMissing(error)) throw error;
      }
    }
    try {
      await this.#call(events, { method: "POST", json: { ...body, id } });
    } catch (error) {
      if (isMissing(error)) throw new CalendarMissing();
      // The id is taken by an earlier attempt or by a copy that was deleted. Both can be reused.
      if (!(error instanceof HttpError && error.status === 409)) throw error;
      await this.#call(`${events}/${id}`, { method: "PUT", json: body });
    }
  }

  async remove(calendarId: string, id: string): Promise<void> {
    await this.#call(`/calendars/${encodeURIComponent(calendarId)}/events/${id}`, { method: "DELETE" }).catch(ignoreMissing);
  }

  async titleOf(calendarId: string, id: string): Promise<string | null> {
    try {
      return (await this.#call<{ summary?: string }>(`/calendars/${encodeURIComponent(calendarId)}/events/${id}?fields=summary`)).summary ?? null;
    } catch (error) {
      ignoreMissing(error);
      return null;
    }
  }

  /** Every copy with this tag that ends after `from`. */
  async list(calendarId: string, tag: string, from: number): Promise<Map<string, VisibleEvent & { end?: VisibleEvent["end"] }>> {
    const found = new Map<string, VisibleEvent>();
    let pageToken = "";
    do {
      const query = new URLSearchParams({
        privateExtendedProperty: `carryover=${tag}`,
        timeMin: new Date(from).toISOString(),
        maxResults: "2500",
        singleEvents: "true",
        fields: "nextPageToken,items(id,summary,location,start,end)",
        ...(pageToken ? { pageToken } : {}),
      });
      try {
        const page = await this.#call<{ items?: (VisibleEvent & { id: string })[]; nextPageToken?: string }>(`/calendars/${encodeURIComponent(calendarId)}/events?${query}`);
        for (const { id, ...event } of page.items ?? []) found.set(id, event);
        pageToken = page.nextPageToken ?? "";
      } catch (error) {
        throw isMissing(error) ? new CalendarMissing() : error;
      }
    } while (pageToken);
    return found;
  }

  async #call<T>(path: string, options: Parameters<typeof call>[1] = {}): Promise<T> {
    await this.#pace.wait();
    try {
      return await call<T>(`${this.#base}${path}`, { ...options, token: this.#token });
    } catch (error) {
      const refused = error instanceof HttpError && error.status === 403 && !isRateLimit(error) && /insufficient|SCOPE|forbidden/i.test(error.code);
      throw refused ? new Disconnected("google", "Carryover is not allowed to write to Google Calendar") : error;
    }
  }
}

/** Google allows 600 requests a minute per person. This lets a first sync start fast, then settles. */
class Pace {
  readonly #started = Date.now();
  #used = 0;

  async wait(): Promise<void> {
    this.#used++;
    const allowed = 400 + ((Date.now() - this.#started) / 1000) * 9;
    if (this.#used > allowed) await new Promise((resolve) => setTimeout(resolve, ((this.#used - allowed) / 9) * 1000));
  }
}

const isMissing = (error: unknown) => error instanceof HttpError && (error.status === 404 || error.status === 410);

function ignoreMissing(error: unknown): void {
  if (!isMissing(error)) throw error;
}
