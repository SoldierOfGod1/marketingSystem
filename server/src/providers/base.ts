/**
 * BaseProvider — the contract for every integration box in the tech-stack diagram.
 *
 * Each concrete provider (Meta, TikTok, Google Ads, Twilio, …) extends this and
 * implements `probe()` (are my credentials present?) and a set of actions.
 *
 * The `call()` helper enforces the house rule:
 *   - credentials present  → run the real vendor request (`live` fn)
 *   - credentials missing   → return a deterministic mock (`mock` fn), never throw
 *   - live request throws    → caught, logged with full context, returned as ok:false
 *
 * This is why the whole system boots with zero setup: no key just means mock mode.
 */
import { createLogger, type Logger } from "../logger.js";
import type { ProviderLayer, ProviderMode, ProviderResult, ProviderStatus } from "../types.js";

export interface ProviderInit {
  key: string;
  name: string;
  layer: ProviderLayer;
}

export abstract class BaseProvider {
  readonly key: string;
  readonly name: string;
  readonly layer: ProviderLayer;
  protected readonly log: Logger;

  constructor(init: ProviderInit) {
    this.key = init.key;
    this.name = init.name;
    this.layer = init.layer;
    this.log = createLogger(`provider:${init.key}`);
  }

  /** True when real credentials are configured. Implemented per provider. */
  abstract get configured(): boolean;

  /** One-line reason surfaced on the dashboard when not configured. */
  protected abstract get missingDetail(): string;

  get mode(): ProviderMode {
    return this.configured ? "live" : "mock";
  }

  status(): ProviderStatus {
    return {
      key: this.key,
      name: this.name,
      layer: this.layer,
      mode: this.mode,
      configured: this.configured,
      detail: this.configured ? "Credentials configured — live." : this.missingDetail,
    };
  }

  /**
   * Run an action with automatic mock fallback + error capture.
   * `live` is only invoked when `configured` is true.
   */
  protected async call<T>(
    action: string,
    live: () => Promise<{ data: T; externalId?: string }>,
    mock: () => { data: T; externalId?: string },
    /**
     * Overrides `configured` for this one call.
     *
     * Most providers are configured once, globally, from .env. The analytics
     * adapters are not: GA4 is live for ExpressBNB and mock for NovaVida at the
     * same moment, because liveness depends on which business holds a stored
     * credential. Without this, a singleton provider would have to claim one
     * answer for all three.
     */
    liveOverride?: boolean,
  ): Promise<ProviderResult<T>> {
    const started = Date.now();
    const isLive = liveOverride ?? this.configured;
    const base = {
      provider: this.key,
      action,
      at: new Date().toISOString(),
    };

    if (!isLive) {
      const m = mock();
      const latencyMs = Date.now() - started;
      this.log.debug("mock action", { action, latencyMs });
      return {
        ...base,
        ok: true,
        mode: "mock",
        data: m.data,
        error: null,
        externalId: m.externalId,
        latencyMs,
      };
    }

    try {
      const r = await live();
      const latencyMs = Date.now() - started;
      this.log.info("live action succeeded", { action, latencyMs, externalId: r.externalId });
      return {
        ...base,
        ok: true,
        mode: "live",
        data: r.data,
        error: null,
        externalId: r.externalId,
        latencyMs,
      };
    } catch (err) {
      const latencyMs = Date.now() - started;
      // Full vendor detail goes to the server log; only the redacted summary
      // crosses the boundary, since ProviderResult.error reaches API clients
      // and vendor bodies can echo back tokens and account identifiers.
      const detail = err instanceof VendorError ? err.detail : err instanceof Error ? err.message : String(err);
      const safe = err instanceof VendorError ? err.message : "provider request failed";
      this.log.error("live action failed", { action, latencyMs, error: detail });
      return {
        ...base,
        ok: false,
        mode: "live",
        data: null,
        error: safe,
        latencyMs,
      };
    }
  }

  /**
   * Minimal fetch wrapper used by live adapters. Throws a `VendorError` on
   * non-2xx: the safe message carries only provider + status code, while the
   * vendor body is kept in `detail` for logging.
   */
  protected async http<T>(url: string, init?: RequestInit): Promise<T> {
    const res = await fetch(url, init);
    const text = await res.text();
    if (!res.ok) {
      throw new VendorError(
        `${this.name} request failed (HTTP ${res.status})`,
        `${this.name} HTTP ${res.status}: ${text.slice(0, 500)}`,
      );
    }
    return (text ? JSON.parse(text) : {}) as T;
  }
}

/**
 * An error with two audiences: `message` is safe to return to an API client,
 * `detail` is for the server log only.
 */
export class VendorError extends Error {
  readonly detail: string;

  constructor(message: string, detail: string) {
    super(message);
    this.name = "VendorError";
    this.detail = detail;
  }
}

/** Helper for deterministic mock ids so the dashboard shows stable-looking data. */
export function mockId(prefix: string): string {
  const n = Math.floor(Date.now() % 1_000_000);
  return `${prefix}_mock_${n}`;
}
