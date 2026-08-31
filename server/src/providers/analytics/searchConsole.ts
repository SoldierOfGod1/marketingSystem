/**
 * Google Search Console — Search Analytics API.
 *
 * Answers the question GA4 cannot: what people typed to find you, and whether
 * Google showed you at all. For NovaVida in particular this is the diagnostic —
 * a site that serves empty HTML to crawlers has impressions near zero, and that
 * number is the evidence.
 *
 * Live per business, on the same terms as GA4: a stored refresh token plus the
 * verified site URL.
 */
import { BaseProvider, VendorError } from "../base.js";
import { accessTokenFor, forgetToken, googleOAuthConfigured } from "./googleAuth.js";
import type { MetricPoint } from "../../data/repos/metrics.js";

const SEARCH_CONSOLE_API = "https://searchconsole.googleapis.com/webmasters/v3";

export interface GscContext {
  /** Verified property, exactly as Search Console lists it: "sc-domain:x.co.za" or a URL prefix. */
  siteUrl: string;
  refreshToken: string;
}

interface SearchAnalyticsResponse {
  rows?: Array<{
    keys?: string[];
    clicks?: number;
    impressions?: number;
    ctr?: number;
    position?: number;
  }>;
}

/** Search Console speaks YYYY-MM-DD; the store wants an instant. */
const dayToIso = (day: string): string => new Date(`${day}T00:00:00.000Z`).toISOString();

/** YYYY-MM-DD, `days` before `from`. */
function daysBefore(from: Date, days: number): string {
  const d = new Date(from.getTime() - days * 86_400_000);
  return d.toISOString().slice(0, 10);
}

export class SearchConsoleProvider extends BaseProvider {
  constructor() {
    super({ key: "searchConsole", name: "Google Search Console", layer: "analytics" });
  }

  get configured(): boolean {
    return googleOAuthConfigured();
  }

  protected get missingDetail(): string {
    return "Set GOOGLE_OAUTH_CLIENT_ID and GOOGLE_OAUTH_CLIENT_SECRET, then connect each business's Search Console property.";
  }

  /**
   * Daily clicks, impressions and average position.
   *
   * Search Console lags by two to three days and simply omits days it has not
   * finished processing, so the window starts further back than it needs to
   * and the absence of recent days is expected rather than an error.
   *
   * `now` is injectable so the date window is testable without freezing time.
   */
  async fetchDailyPerformance(ctx: GscContext | null, days = 28, now: Date = new Date()) {
    return this.call<MetricPoint[]>(
      "fetchDailyPerformance",
      async () => {
        if (!ctx) throw new VendorError("no Search Console context", "called live without a context");
        const res = await this.request(ctx, {
          startDate: daysBefore(now, days),
          endDate: daysBefore(now, 2),
          dimensions: ["date"],
          rowLimit: 500,
        });

        const points: MetricPoint[] = [];
        for (const row of res.rows ?? []) {
          const day = row.keys?.[0];
          if (!day) continue;
          const at = dayToIso(day);
          points.push({ source: "gsc", metric: "clicks", value: row.clicks ?? 0, at });
          points.push({ source: "gsc", metric: "impressions", value: row.impressions ?? 0, at });
          // Position is an average, not a count. Stored anyway because the
          // trend matters; anything totalling it would be wrong, which is why
          // the store's `total` is only ever called with an explicit metric.
          points.push({ source: "gsc", metric: "position", value: row.position ?? 0, at });
        }
        return { data: points };
      },
      () => ({ data: [] }),
      Boolean(ctx) && this.configured,
    );
  }

  /**
   * The queries people actually used, as one dated row per query.
   *
   * Capped at 25. Search Console will return thousands, and the long tail is
   * mostly single impressions that would bloat the metrics table without ever
   * being looked at.
   */
  async fetchTopQueries(ctx: GscContext | null, days = 28, limit = 25, now: Date = new Date()) {
    return this.call<MetricPoint[]>(
      "fetchTopQueries",
      async () => {
        if (!ctx) throw new VendorError("no Search Console context", "called live without a context");
        const endDate = daysBefore(now, 2);
        const res = await this.request(ctx, {
          startDate: daysBefore(now, days),
          endDate,
          dimensions: ["query"],
          rowLimit: limit,
        });

        // Every query row is stamped at the window's end — they describe the
        // period, not a day, and stamping them "now" would create a new row on
        // every ingest for data that has not changed.
        const at = dayToIso(endDate);
        return {
          data: (res.rows ?? []).flatMap((row): MetricPoint[] => {
            const q = row.keys?.[0];
            if (!q) return [];
            return [{
              source: "gsc",
              metric: "query_impressions",
              value: row.impressions ?? 0,
              at,
              dimensions: { query: q },
            }];
          }),
        };
      },
      () => ({ data: [] }),
      Boolean(ctx) && this.configured,
    );
  }

  /** One Search Analytics request, refreshing the token once on a 401. */
  private async request(ctx: GscContext, body: unknown, isRetry = false): Promise<SearchAnalyticsResponse> {
    const token = await accessTokenFor(ctx.refreshToken);
    const url = `${SEARCH_CONSOLE_API}/sites/${encodeURIComponent(ctx.siteUrl)}/searchAnalytics/query`;

    const res = await fetch(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

    if (res.status === 401 && !isRetry) {
      forgetToken(ctx.refreshToken);
      return this.request(ctx, body, true);
    }

    const text = await res.text();
    if (!res.ok) {
      // 403 here almost always means the property is not verified for this
      // account, which is a setup problem and not a transient one — the plan
      // has it turning a setup-checklist row red rather than retrying.
      const unverified = res.status === 403;
      throw new VendorError(
        unverified
          ? "Search Console property is not verified for this account"
          : "Search Console request failed",
        `Search Console HTTP ${res.status}: ${text.slice(0, 500)}`,
      );
    }

    return JSON.parse(text) as SearchAnalyticsResponse;
  }
}
