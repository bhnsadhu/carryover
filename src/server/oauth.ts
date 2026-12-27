import { createHash } from "node:crypto";

export interface Tokens {
  accessToken: string;
  expiresAt: number;
  refreshToken: string | null;
  scopes: string[];
  idToken: string | null;
}

export interface TokenResponse {
  access_token: string;
  expires_in: number;
  refresh_token?: string;
  scope?: string;
  id_token?: string;
}

export interface AuthRequest {
  state: string;
  nonce: string;
  verifier: string;
}

export function readTokens(response: TokenResponse, now: number): Tokens {
  return {
    accessToken: response.access_token,
    expiresAt: now + response.expires_in * 1000,
    refreshToken: response.refresh_token ?? null,
    scopes: response.scope?.split(" ") ?? [],
    idToken: response.id_token ?? null,
  };
}

export const challengeFor = (verifier: string) => createHash("sha256").update(verifier).digest("base64url");

/**
 * Reads an ID token that came straight from the provider's token endpoint over TLS, which
 * is the one case where OpenID Connect allows skipping the signature check (Core 3.1.3.7).
 */
export function readIdToken(idToken: string, expected: { clientId: string; nonce: string; issuer: RegExp; now: number }): Record<string, string | undefined> {
  const payload = idToken.split(".")[1];
  if (!payload) throw new Error("Malformed ID token");
  const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Record<string, string | undefined> & { exp?: number };
  if (claims.aud !== expected.clientId) throw new Error("ID token was issued to another app");
  if (claims.nonce !== expected.nonce) throw new Error("ID token does not match this sign-in");
  if (!expected.issuer.test(claims.iss ?? "")) throw new Error("ID token has an unexpected issuer");
  if (!claims.exp || claims.exp * 1000 < expected.now - 5 * 60_000) throw new Error("ID token has expired");
  return claims;
}
