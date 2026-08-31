/**
 * The metrics store, scoped to a business.
 *
 * One narrow table for every source rather than one table per provider, with
 * `dimensions` carrying whatever shape differs between them. Adding a sixth
 * source is an insert, not a migration.
 *
 * Two rules are enforced here rather than left to callers:
 *
 *   Sources are never merged. GA4 and Cloudflare will disagree about visitors,
 *   and that disagreement is the ad-block rate — the single most useful number
 *   either of them produces. Every read names its source.
 *
 *   Amounts are never totalled across currencies. `total()` refuses money;
 *   `totalByCurrency()` returns one row per currency and lets the caller decide
 *   what, if anything, it means to combine them.
 */
import { nanoid } from "nanoid";
import { query, queryOne } from "../pg.js";
import { isoRequired } from "../rows.js";

/** Where a measurement came from. Matches the CHECK constraint in migration 002. */
export type MetricSource = "ga4" | "gsc" | "cloudflare" | "meta" | "woo";

export interface MetricPoint {
  source: MetricSource;
  metric: string;
  value: number;
  /** Set only for money. Null for counts — a visitor has no currency. */
  currency?: string | null;
  /** What distinguishes simultaneous values of one metric: query, channel, product. */
  dimensions?: Record<string, unknown>;
  /** When the measurement is *about*, not when it was fetched. */
  at: string;
}

export interface StoredMetric extends MetricPoint {
  currency: string | null;
  dimensions: Record<string, unknown>;
}

interface MetricRow {
  source: MetricSource;
  metric: string;
  value: string; // NUMERIC arrives as a string; see toMetric.
  currency: string | null;
  dimensions: Record<string, unknown>;
  at: Date;
}

/**
 * NUMERIC comes back from pg as a string, deliberately — it is arbitrary
 * precision and JS numbers are not. Converting here is safe for the magnitudes
 * this system handles (visitor counts, rand amounts) and keeps the domain type
 * honest. Money large enough to lose precision in a double would need a
 * different representation, and that day is far away for three small
 * businesses.
 */
function toMetric(row: MetricRow): StoredMetric {
  return {
    source: row.source,
    metric: row.metric,
    value: Number(row.value),
    currency: row.currency,
    dimensions: row.dimensions,
    at: isoRequired(row.at),
  };
}

const COLUMNS = "source, metric, value, currency, dimensions, at";

export const metrics = {
  /**
   * Writes a batch.
   *
   * Upserts on the measurement's identity, so replaying an ingest cycle is a
   * no-op and a restated value replaces the old one. Both matter: GA4 restates
   * recent days for up to 48 hours, and any retry would otherwise double count.
   */
  async record(businessId: string, points: readonly MetricPoint[]): Promise<void> {
    // An ingest that found nothing is a normal quiet day, not an error.
    if (points.length === 0) return;

    // One statement rather than one per point: an ingest cycle is 3 businesses
    // × 5 sources × a few metrics, and a round trip each would dominate it.
    const values: string[] = [];
    const params: unknown[] = [];
    for (const p of points) {
      const base = params.length;
      values.push(`($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7}, $${base + 8})`);
      params.push(
        nanoid(), businessId, p.source, p.metric, p.value,
        p.currency ?? null, p.dimensions ?? {}, p.at,
      );
    }

    await query(
      `INSERT INTO metrics (id, business_id, source, metric, value, currency, dimensions, at)
       VALUES ${values.join(", ")}
       ON CONFLICT (business_id, source, metric, at, dimensions) DO UPDATE
         SET value = EXCLUDED.value, currency = EXCLUDED.currency`,
      params,
    );
  },

  /** The most recent measurement, by when it is about — not when it arrived. */
  async latest(businessId: string, source: MetricSource, metric: string): Promise<StoredMetric | null> {
    const row = await queryOne<MetricRow>(
      `SELECT ${COLUMNS} FROM metrics
        WHERE business_id = $1 AND source = $2 AND metric = $3
        ORDER BY at DESC LIMIT 1`,
      [businessId, source, metric],
    );
    return row ? toMetric(row) : null;
  },

  /** Oldest-first, for charting. */
  async series(
    businessId: string, source: MetricSource, metric: string, since: string,
  ): Promise<StoredMetric[]> {
    const rows = await query<MetricRow>(
      `SELECT ${COLUMNS} FROM metrics
        WHERE business_id = $1 AND source = $2 AND metric = $3 AND at >= $4
        ORDER BY at ASC`,
      [businessId, source, metric, since],
    );
    return rows.map(toMetric);
  },

  /**
   * Totals a count over a window.
   *
   * Returns null when nothing was measured, never 0 — the dashboard shows those
   * two facts differently and collapsing them here would remove the choice.
   *
   * Throws if asked to total something carrying a currency. That is not
   * defensive programming for its own sake: `total(revenue)` across ZAR and USD
   * rows returns a number that looks perfectly reasonable and means nothing.
   */
  async total(
    businessId: string, source: MetricSource, metric: string, since: string,
  ): Promise<number | null> {
    const row = await queryOne<{ sum: string | null; currencies: number }>(
      `SELECT SUM(value)::text AS sum, COUNT(DISTINCT currency) AS currencies
         FROM metrics
        WHERE business_id = $1 AND source = $2 AND metric = $3 AND at >= $4`,
      [businessId, source, metric, since],
    );
    if (!row || row.sum === null) return null;

    if (Number(row.currencies) > 0) {
      throw new Error(
        `${metric} carries a currency — use totalByCurrency(); totalling across currencies produces a meaningless number`,
      );
    }
    return Number(row.sum);
  },

  /** One total per currency, sorted, never combined. */
  async totalByCurrency(
    businessId: string, source: MetricSource, metric: string, since: string,
  ): Promise<Array<{ currency: string; total: number }>> {
    const rows = await query<{ currency: string; total: string }>(
      `SELECT currency, SUM(value)::text AS total
         FROM metrics
        WHERE business_id = $1 AND source = $2 AND metric = $3 AND at >= $4
          AND currency IS NOT NULL
        GROUP BY currency
        ORDER BY currency`,
      [businessId, source, metric, since],
    );
    return rows.map((r) => ({ currency: r.currency, total: Number(r.total) }));
  },
};
