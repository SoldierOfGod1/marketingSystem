/**
 * Webhook signature verification.
 *
 * The previous implementation compared a plaintext header with `===` and
 * returned `true` outright when no secret was configured. This computes a real
 * HMAC-SHA256 over the *raw request body* and fails closed in every ambiguous
 * case: no secret, no signature header, unparseable header, body not captured.
 */
import { createHmac } from "node:crypto";
import type { Request } from "express";
import { safeEqual } from "../security/secrets.js";

/**
 * Headers we accept a signature on, in priority order.
 * `x-hub-signature-256` is what Meta/GitHub send; the generic one is for our
 * own callers. Twilio signs differently (over the URL + sorted params) and is
 * intentionally not claimed here — see `verifySignature` docs.
 */
const SIGNATURE_HEADERS = ["x-hub-signature-256", "x-webhook-signature"] as const;

/** Express `Request` once the raw-body capture below has run. */
export interface RawBodyRequest extends Request {
  rawBody?: Buffer;
}

export interface VerificationResult {
  valid: boolean;
  /** Safe to log — never contains the secret or the presented signature. */
  reason: string;
  /** The verified signature, for replay bookkeeping. Only set when valid. */
  signature?: string;
}

/** Strip an optional `sha256=` prefix and normalise casing. */
function normalise(header: string): string | null {
  const trimmed = header.trim();
  const value = trimmed.toLowerCase().startsWith("sha256=") ? trimmed.slice(7) : trimmed;
  return /^[a-f0-9]{64}$/i.test(value) ? value.toLowerCase() : null;
}

function presentedSignature(req: Request): string | null {
  for (const name of SIGNATURE_HEADERS) {
    const raw = req.header(name);
    if (raw) return normalise(raw);
  }
  return null;
}

/**
 * Verify an inbound webhook.
 *
 * Note: this implements the HMAC-over-raw-body scheme used by Meta and by our
 * own callers. Twilio's `X-Twilio-Signature` is a different algorithm and a
 * Twilio webhook will be rejected here until a dedicated verifier is added.
 */
export function verifySignature(req: RawBodyRequest, secret: string | undefined): VerificationResult {
  if (!secret) return { valid: false, reason: "no WEBHOOK_SECRET configured" };

  const raw = req.rawBody;
  if (!raw || raw.length === 0) return { valid: false, reason: "raw body unavailable or empty" };

  const presented = presentedSignature(req);
  if (!presented) return { valid: false, reason: "missing or malformed signature header" };

  const expected = createHmac("sha256", secret).update(raw).digest("hex");
  return safeEqual(presented, expected)
    ? { valid: true, reason: "ok", signature: presented }
    : { valid: false, reason: "signature mismatch" };
}

/** Helper for callers/tests that need to produce a valid signature. */
export function signPayload(body: string | Buffer, secret: string): string {
  return `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
}

/**
 * Replay guard.
 *
 * A valid signature stays valid forever, so a captured request could be
 * replayed to fire the same side effect repeatedly — `inbound-sms` sends a real
 * SMS. Remembering recently-seen signatures makes delivery idempotent within
 * the window. Vendors that retry after a non-2xx will be suppressed for that
 * window, which is the intended trade-off: we already returned 202.
 */
export class ReplayGuard {
  private readonly seen = new Map<string, number>();

  constructor(private readonly ttlMs: number = 5 * 60_000) {}

  /** True the first time a signature is presented, false on any replay. */
  accept(signature: string, now: number = Date.now()): boolean {
    this.sweep(now);
    if (this.seen.has(signature)) return false;
    this.seen.set(signature, now + this.ttlMs);
    return true;
  }

  private sweep(now: number): void {
    for (const [sig, expiresAt] of this.seen) {
      if (expiresAt <= now) this.seen.delete(sig);
    }
  }
}
