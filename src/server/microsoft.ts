import { GRAPH_FIELDS, type GraphEvent, readGraphEvent } from "../engine/graph.ts";
import { DAY } from "../engine/time.ts";
import type { Snapshot, SyncWindow } from "../engine/types.ts";
import type { Config, OAuthClient } from "./config.ts";
import { Disconnected } from "./errors.ts";
import { HttpError, call } from "./http.ts";
import { type AuthRequest, type TokenResponse, type Tokens, challengeFor, readIdToken, readTokens } from "./oauth.ts";

/** Read-only. Carryover can't change anything in Outlook. */
export const MICROSOFT_SCOPES = "openid email profile offline_access Calendars.Read";

/** Graph allows just under seven days. */
const SUBSCRIPTION_LENGTH = 6.5 * DAY;

export class Microsoft {
  readonly #config: Config;
  readonly #client: OAuthClient;

  constructor(config: Config, client: OAuthClient) {
    this.#config = config;
    this.#client = client;
  }

  get redirectUri(): string {
    return `${this.#config.appUrl}/api/microsoft/callback`;
  }

  authUrl({ state, nonce, verifier }: AuthRequest): string {
    const url = new URL(this.#config.endpoints.microsoftAuth);
    url.search = new URLSearchParams({
      client_id: this.#client.id,
      redirect_uri: this.redirectUri,
      response_type: "code",
      response_mode: "query",
      scope: MICROSOFT_SCOPES,
      prompt: "select_account",
      state,
      nonce,
      code_challenge: challengeFor(verifier),
      code_challenge_method: "S256",
    }).toString();
    return url.toString();
  }

  async exchange(code: string, { verifier, nonce }: AuthRequest, now: number): Promise<{ tokens: Tokens; account: { id: string; email: string } }> {
    const form = { ...this.#credentials(), grant_type: "authorization_code", code, code_verifier: verifier, redirect_uri: this.redirectUri };
    const tokens = readTokens(await call<TokenResponse>(this.#config.endpoints.microsoftToken, { method: "POST", attempts: 1, form }), now);
    const claims = readIdToken(tokens.idToken ?? "", { clientId: this.#client.id, nonce, issuer: /^https:\/\/login\.microsoftonline\.com\/[^/]+\/v2\.0$/, now });
    if (!claims.sub) throw new Error("Microsoft did not say who signed in");
    return { tokens, account: { id: `${claims.tid}:${claims.oid ?? claims.sub}`, email: claims.email ?? claims.preferred_username ?? "Outlook" } };
  }

  async refresh(refreshToken: string, now: number): Promise<Tokens> {
    try {
      const form = { ...this.#credentials(), grant_type: "refresh_token", refresh_token: refreshToken, scope: MICROSOFT_SCOPES };
      return readTokens(await call<TokenResponse>(this.#config.endpoints.microsoftToken, { method: "POST", form }), now);
    } catch (error) {
      // An expired app secret comes back as invalid_client. That is ours to fix, so it must
      // not tell everybody to sign in again.
      if (error instanceof HttpError && /^(invalid_grant|interaction_required|consent_required)$/.test(error.code)) {
        throw new Disconnected("outlook", "Microsoft asked for a new sign-in");
      }
      throw error;
    }
  }

  async read(accessToken: string, window: SyncWindow): Promise<Snapshot> {
    const query = new URLSearchParams({
      startDateTime: new Date(window.start).toISOString(),
      endDateTime: new Date(window.end).toISOString(),
      $select: GRAPH_FIELDS,
      $top: "250",
    });
    const headers = { prefer: 'IdType="ImmutableId", outlook.body-content-type="text"' };
    const snapshot: Snapshot = { events: [], unreadable: [] };
    let next: string | undefined = `${this.#config.endpoints.graph}/me/calendarView?${query}`;
    while (next) {
      // Page links come from the response, so make sure the token only ever goes to Graph.
      if (new URL(next).origin !== new URL(this.#config.endpoints.graph).origin) throw new Error("Outlook sent an unexpected page link");
      const page: { value: GraphEvent[]; "@odata.nextLink"?: string } = await this.#graph(next, { token: accessToken, headers, timeout: 40_000 });
      if (!Array.isArray(page?.value)) throw new Error("Outlook sent an incomplete answer");
      for (const raw of page.value) {
        const event = readGraphEvent(raw);
        if ("reason" in event) snapshot.unreadable.push(event);
        else snapshot.events.push(event);
      }
      next = page["@odata.nextLink"];
    }
    return snapshot;
  }

  async subscribe(accessToken: string, notifyUrl: string, clientState: string, now: number): Promise<{ id: string; expiresAt: number }> {
    const expiresAt = now + SUBSCRIPTION_LENGTH;
    const { id } = await this.#graph<{ id: string }>(`${this.#config.endpoints.graph}/subscriptions`, {
      method: "POST",
      token: accessToken,
      attempts: 2,
      json: {
        changeType: "created,updated,deleted",
        resource: "me/events",
        notificationUrl: notifyUrl,
        lifecycleNotificationUrl: notifyUrl,
        expirationDateTime: new Date(expiresAt).toISOString(),
        clientState,
      },
    });
    return { id, expiresAt };
  }

  /** Null when Microsoft has already dropped the subscription and a new one is needed. */
  async renew(accessToken: string, id: string, now: number): Promise<number | null> {
    const expiresAt = now + SUBSCRIPTION_LENGTH;
    try {
      await this.#graph(`${this.#config.endpoints.graph}/subscriptions/${id}`, { method: "PATCH", token: accessToken, json: { expirationDateTime: new Date(expiresAt).toISOString() } });
      return expiresAt;
    } catch (error) {
      if (error instanceof HttpError && error.status === 404) return null;
      throw error;
    }
  }

  async unsubscribe(accessToken: string, id: string): Promise<void> {
    await this.#graph(`${this.#config.endpoints.graph}/subscriptions/${id}`, { method: "DELETE", token: accessToken, attempts: 2 });
  }

  async #graph<T>(url: string, options: Parameters<typeof call>[1]): Promise<T> {
    try {
      return await call<T>(url, options);
    } catch (error) {
      if (error instanceof HttpError && /MailboxNotEnabledForRESTAPI|MailboxNotSupported/i.test(error.code)) {
        throw new Disconnected("outlook", "This Microsoft account has no Outlook calendar");
      }
      if (error instanceof HttpError && error.status === 403 && /AccessDenied|Authorization_RequestDenied/i.test(error.code)) {
        throw new Disconnected("outlook", "Microsoft no longer lets Carryover read this calendar");
      }
      throw error;
    }
  }

  #credentials() {
    return { client_id: this.#client.id, client_secret: this.#client.secret };
  }
}
