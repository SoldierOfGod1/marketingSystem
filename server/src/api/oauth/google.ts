/**
 * The Google connect flow.
 *
 * Replaces the alternative, which was asking the owner to mint a refresh token
 * by hand in Google's OAuth Playground, three times, once per business. That is
 * fiddly enough to be a real barrier to the system ever showing a real number,
 * and it teaches the wrong habit — pasting long-lived credentials around.
 *
 * One consent per business covers both sources. Google issues a single refresh
 * token for the scopes granted, and it is stored twice: once under `ga4` with
 * the property id, once under `searchConsole` with the site URL. Storing it
 * twice rather than once-and-shared is deliberate — disconnecting Search
 * Console must not silently take GA4 down with it.
 */
import { config } from "../../config.js";
import { createLogger } from "../../logger.js";
import { credentials } from "../../data/repos/credentials.js";
import {
  serialiseGa4Secret,
  serialiseGscSecret,
  serialiseYoutubeSecret,
} from "../../providers/analytics/connection.js";
import type { OAuthState } from "./state.js";

const log = createLogger("api:oauth:google");

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";

/** Only what each source needs. The websites are read-only. */
const SCOPE_GA4 = "https://www.googleapis.com/auth/analytics.readonly";
const SCOPE_GSC = "https://www.googleapis.com/auth/webmasters.readonly";
/** YouTube reads the channel and its analytics, and uploads — the one write
 *  scope here, asked for only when a channel is being connected. Every post
 *  still goes through the owner's approval before anything is uploaded. */
const SCOPES_YOUTUBE = [
  "https://www.googleapis.com/auth/youtube.readonly",
  "https://www.googleapis.com/auth/yt-analytics.readonly",
  "https://www.googleapis.com/auth/youtube.upload",
];

/**
 * Where Google sends the browser back.
 *
 * Must match a redirect URI registered on the OAuth client exactly, including
 * the port and the absence of a trailing slash — Google compares it as a
 * string, and a mismatch is the single most common reason this flow fails.
 */
export function redirectUri(): string {
  return config.googleOAuthRedirectUri ?? `http://localhost:${config.port}/oauth/google/callback`;
}

/** Scopes for the sources this particular flow is connecting. */
function scopesFor(state: OAuthState): string[] {
  const scopes: string[] = [];
  if (state.ga4PropertyId) scopes.push(SCOPE_GA4);
  if (state.gscSiteUrl) scopes.push(SCOPE_GSC);
  if (state.youtubeChannelId) scopes.push(...SCOPES_YOUTUBE);
  return scopes;
}

/**
 * The consent URL to send the owner to.
 *
 * `access_type=offline` with `prompt=consent` is what guarantees a refresh
 * token comes back. Google omits it on re-authorisation otherwise, which
 * produces a flow that appears to succeed and stores nothing usable — the
 * failure mode this whole module exists to remove.
 */
export function consentUrl(signedState: string, state: OAuthState): string {
  const url = new URL(AUTH_URL);
  url.searchParams.set("client_id", config.googleOAuthClientId ?? "");
  url.searchParams.set("redirect_uri", redirectUri());
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", scopesFor(state).join(" "));
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent");
  url.searchParams.set("include_granted_scopes", "true");
  url.searchParams.set("state", signedState);
  return url.toString();
}

export class OAuthExchangeError extends Error {}

/**
 * Trade the one-time code for a refresh token.
 *
 * Neither the code nor the token is ever logged or returned to the caller. The
 * only thing that leaves this function is the token, straight into the vault.
 */
export async function exchangeCode(code: string): Promise<string> {
  if (!config.googleOAuthClientId || !config.googleOAuthClientSecret) {
    throw new OAuthExchangeError("Google OAuth is not configured on this server");
  }

  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: config.googleOAuthClientId,
      client_secret: config.googleOAuthClientSecret,
      redirect_uri: redirectUri(),
      grant_type: "authorization_code",
    }),
  });

  const text = await res.text();
  if (!res.ok) {
    // The body echoes request parameters back, so it is logged and never
    // surfaced to the browser.
    log.error("authorisation code exchange rejected", { status: res.status, body: text.slice(0, 300) });
    throw new OAuthExchangeError("Google rejected the authorisation — please try connecting again");
  }

  const parsed = JSON.parse(text) as { refresh_token?: string };
  if (!parsed.refresh_token) {
    // Almost always means the account had already granted these scopes and
    // Google reissued without a refresh token. `prompt=consent` is supposed to
    // prevent it; if it happens, revoking access at
    // myaccount.google.com/permissions and reconnecting fixes it.
    log.error("token response carried no refresh token");
    throw new OAuthExchangeError(
      "Google returned no refresh token. Remove this app at myaccount.google.com/permissions, then connect again.",
    );
  }

  return parsed.refresh_token;
}

/**
 * Store the connection for whichever sources this flow was started for.
 *
 * Returns what was connected so the callback can say so, rather than
 * redirecting to a generic success the owner has to verify by hand.
 */
export async function storeConnection(state: OAuthState, refreshToken: string): Promise<string[]> {
  const connected: string[] = [];

  if (state.ga4PropertyId) {
    await credentials.put(
      state.businessId,
      "ga4",
      serialiseGa4Secret({ propertyId: state.ga4PropertyId, refreshToken }),
    );
    connected.push("ga4");
  }

  if (state.gscSiteUrl) {
    await credentials.put(
      state.businessId,
      "searchConsole",
      serialiseGscSecret({ siteUrl: state.gscSiteUrl, refreshToken }),
    );
    connected.push("searchConsole");
  }

  if (state.youtubeChannelId) {
    await credentials.put(
      state.businessId,
      "youtube",
      serialiseYoutubeSecret({ channelId: state.youtubeChannelId, refreshToken }),
    );
    connected.push("youtube");
  }

  log.info("google account connected", { businessId: state.businessId, sources: connected });
  return connected;
}

/**
 * Where to send the browser once the flow ends.
 *
 * Built from the configured CORS origins rather than from anything in the
 * request. A redirect target taken from user input is an open redirect, and
 * this endpoint is unauthenticated by necessity.
 */
export function dashboardReturnUrl(params: Record<string, string>): string {
  const origin = config.corsOrigins[0] ?? "http://localhost:3000";
  const url = new URL("/portfolio", origin);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  url.hash = "connect";
  return url.toString();
}

/** Guards against a caller passing something that is not a Google code. */
export function looksLikeCode(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length < 2048;
}
