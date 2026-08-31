/**
 * Google OAuth token exchange.
 *
 * Google access tokens last an hour. A three-business ingest running hourly
 * will therefore hit an expired token routinely — not as an edge case but as
 * the normal path — so refresh has to be ordinary machinery rather than error
 * handling bolted on later.
 *
 * The client id and secret are per-application and live in .env. The refresh
 * token is per-business and lives in the credential vault, because ExpressBNB
 * and Dripfontein authorise separate Google accounts.
 */
import { config } from "../../config.js";
import { createLogger } from "../../logger.js";
import { VendorError } from "../base.js";

const log = createLogger("provider:googleAuth");

const TOKEN_URL = "https://oauth2.googleapis.com/token";

/** Access tokens are cached until shortly before they expire, per refresh token. */
interface CachedToken {
  accessToken: string;
  expiresAt: number;
}

/**
 * Keyed by refresh token, so two businesses never share an access token.
 *
 * In memory only: a lost cache costs one extra refresh call, whereas persisting
 * access tokens would mean storing a second live credential for no benefit.
 */
const cache = new Map<string, CachedToken>();

/**
 * Refresh a minute early. A token that expires between the check and the
 * request is indistinguishable from a revoked one at the point of failure, and
 * this removes the whole class of it.
 */
const EXPIRY_MARGIN_MS = 60_000;

export function googleOAuthConfigured(): boolean {
  return Boolean(config.googleOAuthClientId && config.googleOAuthClientSecret);
}

/**
 * Exchanges a refresh token for an access token, using the cache when valid.
 *
 * Throws `VendorError` when Google refuses. A refusal here is nearly always a
 * revoked or wrongly-scoped grant, which no amount of retrying fixes — the
 * caller's job is to disable the source and tell the owner to reconnect, not
 * to try again in a minute.
 */
export async function accessTokenFor(refreshToken: string): Promise<string> {
  const cached = cache.get(refreshToken);
  if (cached && cached.expiresAt > Date.now() + EXPIRY_MARGIN_MS) {
    return cached.accessToken;
  }

  if (!googleOAuthConfigured()) {
    throw new VendorError(
      "Google OAuth is not configured",
      "GOOGLE_OAUTH_CLIENT_ID / GOOGLE_OAUTH_CLIENT_SECRET are missing",
    );
  }

  const body = new URLSearchParams({
    client_id: config.googleOAuthClientId ?? "",
    client_secret: config.googleOAuthClientSecret ?? "",
    refresh_token: refreshToken,
    grant_type: "refresh_token",
  });

  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  const text = await res.text();

  if (!res.ok) {
    // The response body echoes back parts of the request, so it is logged and
    // never returned across the provider boundary.
    log.error("token refresh rejected", { status: res.status });
    throw new VendorError(
      "Google rejected the stored authorisation — reconnect the account",
      `token refresh HTTP ${res.status}: ${text.slice(0, 300)}`,
    );
  }

  const parsed = JSON.parse(text) as { access_token?: string; expires_in?: number };
  if (!parsed.access_token) {
    throw new VendorError(
      "Google returned no access token — reconnect the account",
      `token refresh returned no access_token: ${text.slice(0, 300)}`,
    );
  }

  // Default to the documented hour if Google omits expires_in.
  const ttlMs = (parsed.expires_in ?? 3600) * 1000;
  cache.set(refreshToken, { accessToken: parsed.access_token, expiresAt: Date.now() + ttlMs });

  return parsed.access_token;
}

/** Drops a cached token, so the next call re-refreshes. Used after a 401. */
export function forgetToken(refreshToken: string): void {
  cache.delete(refreshToken);
}

/** Test seam — the cache is module state and would otherwise leak between suites. */
export function clearTokenCache(): void {
  cache.clear();
}
