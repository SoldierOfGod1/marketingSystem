/**
 * Google Analytics 4 — Data API v1beta.
 *
 * The first source of numbers nobody in this system made up. Everything the
 * dashboard's traffic tiles will show comes through here.
 *
 * Live or mock is decided **per business**, not globally: ExpressBNB can be
 * connected while NovaVida is not, and the adapter must be able to say so for
 * each in the same breath. A business is live when it has both a stored refresh
 * token and a property id.
 */
import { BaseProvider, VendorError } from "../base.js";
import { accessTokenFor, forgetToken, googleOAuthConfigured } from "./googleAuth.js";
import type { MetricPoint } from "../../data/repos/metrics.js";

const DATA_API = "https://analyticsdata.googleapis.com/v1beta";

/** Per-business connection details. Null when the business is not connected. */
export interface Ga4Context {
  /** Numeric GA4 property id, e.g. "480123456". */
  propertyId: string;
  /** Long-lived refresh token from the credential vault. */
  refreshToken: string;
}

interface RunReportResponse {
  rows?: Array<{
    dimensionValues?: Array<{ value?: string }>;
    metricValues?: Array<{ value?: string }>;
  }>;
}

/**
 * A GA4 date (YYYYMMDD) as an ISO timestamp at UTC midnight.
 *
 * The measurement is about a *day*, so it is stamped at the start of that day
 * rather than at fetch time. Getting this wrong would make every re-ingest look
 * like a new measurement and defeat the idempotency key on the metrics table.
 */
function ga4DateToIso(yyyymmdd: string): string {
  const year = Number(yyyymmdd.slice(0, 4));
  const month = Number(yyyymmdd.slice(4, 6));
  const day = Number(yyyymmdd.slice(6, 8));
  return new Date(Date.UTC(year, month - 1, day)).toISOString();
}

export class Ga4Provider extends BaseProvider {
  constructor() {
    super({ key: "ga4", name: "Google Analytics 4", layer: "analytics" });
  }

  /**
   * Whether the *application* can talk to Google at all.
   *
   * Per-business connection is a separate question answered by `Ga4Context`;
   * this is only about the OAuth client, which is shared.
   */
  get configured(): boolean {
    return googleOAuthConfigured();
  }

  protected get missingDetail(): string {
    return "Set GOOGLE_OAUTH_CLIENT_ID and GOOGLE_OAUTH_CLIENT_SECRET, then connect each business's Google account.";
  }

  /**
   * Daily visitors and sessions for the last `days` days.
   *
   * Returns metric points ready for the store rather than a vendor-shaped
   * response, so the ingest loop has no GA4 knowledge in it and swapping the
   * source later does not ripple outward.
   *
   * `ctx` null means this business has not connected Google — the call returns
   * deterministic mock data and is labelled `mock`, exactly as every other
   * unconfigured provider in this codebase does.
   */
  async fetchDailyTraffic(ctx: Ga4Context | null, days = 28) {
    return this.call<MetricPoint[]>(
      "fetchDailyTraffic",
      async () => {
        if (!ctx) throw new VendorError("no GA4 context", "fetchDailyTraffic called live without a context");
        const rows = await this.runReport(ctx, {
          dateRanges: [{ startDate: `${days}daysAgo`, endDate: "yesterday" }],
          dimensions: [{ name: "date" }],
          metrics: [{ name: "totalUsers" }, { name: "sessions" }],
        });

        const points: MetricPoint[] = [];
        for (const row of rows.rows ?? []) {
          const date = row.dimensionValues?.[0]?.value;
          if (!date) continue;
          const at = ga4DateToIso(date);
          const users = Number(row.metricValues?.[0]?.value ?? 0);
          const sessions = Number(row.metricValues?.[1]?.value ?? 0);
          points.push({ source: "ga4", metric: "visitors", value: users, at });
          points.push({ source: "ga4", metric: "sessions", value: sessions, at });
        }
        return { data: points };
      },
      () => ({ data: [] }),
      // Live only when this specific business is connected.
      Boolean(ctx) && this.configured,
    );
  }

  /**
   * Conversions for the last `days` days, by event name.
   *
   * What counts as a conversion differs per business — a booking, a lead form,
   * an order — so the event name is a dimension rather than three hardcoded
   * metrics.
   */
  async fetchConversions(ctx: Ga4Context | null, days = 28) {
    return this.call<MetricPoint[]>(
      "fetchConversions",
      async () => {
        if (!ctx) throw new VendorError("no GA4 context", "fetchConversions called live without a context");
        const rows = await this.runReport(ctx, {
          dateRanges: [{ startDate: `${days}daysAgo`, endDate: "yesterday" }],
          dimensions: [{ name: "date" }, { name: "eventName" }],
          metrics: [{ name: "eventCount" }],
        });

        const points: MetricPoint[] = [];
        for (const row of rows.rows ?? []) {
          const date = row.dimensionValues?.[0]?.value;
          const event = row.dimensionValues?.[1]?.value;
          if (!date || !event) continue;
          points.push({
            source: "ga4",
            metric: "conversions",
            value: Number(row.metricValues?.[0]?.value ?? 0),
            at: ga4DateToIso(date),
            dimensions: { event },
          });
        }
        return { data: points };
      },
      () => ({ data: [] }),
      Boolean(ctx) && this.configured,
    );
  }

  /**
   * One Data API request, refreshing the access token once on a 401.
   *
   * The single retry is the whole of the plan's "refresh once, then raise"
   * rule. A second 401 after a fresh token is not a timing problem — the grant
   * has been revoked or the property is no longer accessible — and retrying
   * further would just burn quota on the way to the same answer.
   */
  private async runReport(ctx: Ga4Context, body: unknown, isRetry = false): Promise<RunReportResponse> {
    const token = await accessTokenFor(ctx.refreshToken);
    const url = `${DATA_API}/properties/${encodeURIComponent(ctx.propertyId)}:runReport`;

    const res = await fetch(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

    if (res.status === 401 && !isRetry) {
      // The cached token was stale. Drop it and try exactly once more.
      forgetToken(ctx.refreshToken);
      return this.runReport(ctx, body, true);
    }

    const text = await res.text();
    if (!res.ok) {
      // 429 is quota, which the caller should back off from rather than treat
      // as a broken connection — named separately so it can be told apart.
      const quota = res.status === 429;
      throw new VendorError(
        quota
          ? "GA4 quota exhausted — showing the last good numbers"
          : "GA4 request failed — reconnect Google if this persists",
        `GA4 HTTP ${res.status}: ${text.slice(0, 500)}`,
      );
    }

    return JSON.parse(text) as RunReportResponse;
  }
}
