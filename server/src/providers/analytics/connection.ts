/**
 * Per-business Google connection details, read from the credential vault.
 *
 * GA4 needs a refresh token *and* a property id. Search Console needs a refresh
 * token *and* a verified site URL. Neither half does anything alone, so each
 * pair is stored as one credential rather than as a secret in the vault plus a
 * setting kept somewhere else — two stores that can drift out of step, where
 * disconnecting Google would leave a stale property id behind for the next
 * token to be silently paired with.
 *
 * The property id and site URL are not secrets, and nothing here pretends they
 * are. They ride along because they share the token's lifetime.
 *
 * Everything in this module fails closed. A connection that will not parse
 * disables that source for that business and leaves the other businesses'
 * ingest untouched — a broken ExpressBNB connection must not cost Dripfontein
 * its numbers.
 */
import { credentials } from "../../data/repos/credentials.js";
import { createLogger } from "../../logger.js";
import type { Ga4Context } from "./ga4.js";
import type { GscContext } from "./searchConsole.js";

const log = createLogger("provider:googleConnection");

/**
 * Reads one required string field.
 *
 * Blank is treated exactly as missing. A property id of `"   "` is not a
 * connection someone half-made; it is a connection that will never work, and
 * accepting it would produce a provider that reports live and returns nothing.
 */
function requiredField(parsed: Record<string, unknown>, field: string, kind: string): string {
  const raw = parsed[field];
  const value = typeof raw === "string" ? raw.trim() : "";
  if (!value) {
    throw new Error(`${kind} connection is missing ${field}`);
  }
  return value;
}

function parseObject(secret: string, kind: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(secret);
  } catch {
    // Deliberately says nothing about the content — this string is a secret,
    // and a parse error is the one place it would be tempting to echo it back.
    throw new Error(`${kind} connection is not valid JSON`);
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error(`${kind} connection is not valid JSON object`);
  }
  return parsed as Record<string, unknown>;
}

export function parseGa4Secret(secret: string): Ga4Context {
  const parsed = parseObject(secret, "GA4");
  return {
    propertyId: requiredField(parsed, "propertyId", "GA4"),
    refreshToken: requiredField(parsed, "refreshToken", "GA4"),
  };
}

/** A YouTube channel and the grant that can read it and post to it. */
export interface YoutubeContext {
  channelId: string;
  refreshToken: string;
}

export function parseYoutubeSecret(secret: string): YoutubeContext {
  const parsed = parseObject(secret, "YouTube");
  return {
    channelId: requiredField(parsed, "channelId", "YouTube"),
    refreshToken: requiredField(parsed, "refreshToken", "YouTube"),
  };
}

export function parseGscSecret(secret: string): GscContext {
  const parsed = parseObject(secret, "Search Console");
  return {
    siteUrl: requiredField(parsed, "siteUrl", "Search Console"),
    refreshToken: requiredField(parsed, "refreshToken", "Search Console"),
  };
}

/** The shape the dashboard posts, and the only shape the parsers accept. */
export const serialiseGa4Secret = (ctx: Ga4Context): string => JSON.stringify(ctx);
export const serialiseGscSecret = (ctx: GscContext): string => JSON.stringify(ctx);
export const serialiseYoutubeSecret = (ctx: YoutubeContext): string => JSON.stringify(ctx);

/**
 * Resolve a stored connection, or null when there is nothing usable.
 *
 * Null covers three different situations on purpose — never connected, vault
 * unavailable, and stored-but-unparseable — because the adapters do the same
 * thing in all three: run in mock mode for this business. The distinction is
 * preserved in the log, which is where it is actionable.
 */
async function contextFor<T>(
  businessId: string,
  provider: "ga4" | "searchConsole" | "youtube",
  parse: (secret: string) => T,
): Promise<T | null> {
  let secret: string | null;
  try {
    secret = await credentials.reveal(businessId, provider);
  } catch (err) {
    // reveal() throws only when a row exists but will not decrypt — a rotated
    // key or a tampered row. It has already logged the detail; this source is
    // disabled for this business until the credential is re-entered.
    log.error("stored Google credential could not be decrypted — source disabled", {
      businessId,
      provider,
      error: err instanceof Error ? err.message : "unknown",
    });
    return null;
  }

  if (secret === null) return null;

  try {
    return parse(secret);
  } catch (err) {
    log.error("stored Google connection is malformed — source disabled", {
      businessId,
      provider,
      error: err instanceof Error ? err.message : "unknown",
    });
    return null;
  }
}

export const ga4ContextFor = (businessId: string): Promise<Ga4Context | null> =>
  contextFor(businessId, "ga4", parseGa4Secret);

export const gscContextFor = (businessId: string): Promise<GscContext | null> =>
  contextFor(businessId, "searchConsole", parseGscSecret);

export const youtubeContextFor = (businessId: string): Promise<YoutubeContext | null> =>
  contextFor(businessId, "youtube", parseYoutubeSecret);
