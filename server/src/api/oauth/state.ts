/**
 * Signed state for the Google OAuth round trip.
 *
 * The callback cannot be authenticated the way every other route is: Google
 * redirects the owner's *browser* to it, and a browser has no API key. So the
 * `state` parameter is the whole of the trust boundary. Unsigned, anyone who
 * could reach the callback could complete a flow with their own authorisation
 * code and have their Google account's refresh token written into the owner's
 * vault — after which every "measurement" would come from a property they
 * control, and nothing about the dashboard would look wrong.
 *
 * The design is deliberately boring: HMAC-SHA256 over a compact JSON payload,
 * compared in constant time, with a short expiry and a nonce. Nothing secret
 * travels in the state — the property id and site URL are public values — so
 * this signs rather than encrypts.
 */
import crypto from "node:crypto";

/** How long a started flow stays completable. A consent screen left open past
 *  this is an abandoned flow, not a resumed one. */
const TTL_MS = 10 * 60 * 1000;

export interface OAuthState {
  businessId: string;
  /** Present when the flow should connect GA4. */
  ga4PropertyId?: string;
  /** Present when the flow should connect Search Console. */
  gscSiteUrl?: string;
  /** Present when the flow should connect a YouTube channel ("UC…" id). */
  youtubeChannelId?: string;
}

/** The payload as it travels: the caller's fields plus replay defences. */
interface SignedPayload extends OAuthState {
  /** Expiry, epoch ms. */
  exp: number;
  /** Makes two otherwise identical flows produce different tokens. */
  nonce: string;
}

const b64 = (value: string): string => Buffer.from(value, "utf8").toString("base64url");

function hmac(payload: string, secret: string): string {
  return crypto.createHmac("sha256", secret).update(payload).digest("base64url");
}

/**
 * Constant-time compare that tolerates length mismatch.
 *
 * `timingSafeEqual` throws on differing lengths, and letting that throw would
 * itself leak length through the error path.
 */
function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}

export function signState(state: OAuthState, secret: string): string {
  if (!state.ga4PropertyId && !state.gscSiteUrl && !state.youtubeChannelId) {
    // A flow that would connect nothing still costs the owner a consent screen
    // and still mints a refresh token. Refuse it at the source.
    throw new Error("oauth state needs at least one of ga4PropertyId, gscSiteUrl or youtubeChannelId");
  }

  const payload: SignedPayload = {
    businessId: state.businessId,
    ...(state.ga4PropertyId ? { ga4PropertyId: state.ga4PropertyId } : {}),
    ...(state.gscSiteUrl ? { gscSiteUrl: state.gscSiteUrl } : {}),
    ...(state.youtubeChannelId ? { youtubeChannelId: state.youtubeChannelId } : {}),
    exp: Date.now() + TTL_MS,
    nonce: crypto.randomBytes(12).toString("base64url"),
  };

  const encoded = b64(JSON.stringify(payload));
  return `${encoded}.${hmac(encoded, secret)}`;
}

/**
 * Verify and decode, or null.
 *
 * Every failure returns null rather than throwing or distinguishing itself.
 * Telling a caller whether their state was expired, malformed or wrongly signed
 * is a free oracle, and the callback's response to all three is identical
 * anyway: send the owner back to the dashboard to start again.
 */
export function verifyState(token: string, secret: string): OAuthState | null {
  const parts = token.split(".");
  if (parts.length !== 2) return null;

  const [encoded, signature] = parts;
  if (!encoded || !signature) return null;
  if (!safeEqual(signature, hmac(encoded, secret))) return null;

  let payload: SignedPayload;
  try {
    const parsed: unknown = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
    if (typeof parsed !== "object" || parsed === null) return null;
    payload = parsed as SignedPayload;
  } catch {
    return null;
  }

  if (typeof payload.businessId !== "string" || !payload.businessId) return null;
  if (typeof payload.exp !== "number" || Date.now() > payload.exp) return null;

  return {
    businessId: payload.businessId,
    ...(payload.ga4PropertyId ? { ga4PropertyId: payload.ga4PropertyId } : {}),
    ...(payload.gscSiteUrl ? { gscSiteUrl: payload.gscSiteUrl } : {}),
    ...(payload.youtubeChannelId ? { youtubeChannelId: payload.youtubeChannelId } : {}),
  };
}
