/**
 * The metrics store.
 *
 * This is where every real number will land once GA4, Search Console,
 * WooCommerce and Cloudflare are connected. Two properties matter more than
 * the rest, and both come straight from the plan:
 *
 *   - Sources are never merged. When GA4 and Cloudflare disagree about visitor
 *     count, the divergence IS the signal (it is the ad-block rate) and
 *     averaging it away destroys the only interesting thing about it.
 *   - Amounts carry their currency. ZAR and USD must never be added.
 */
import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { metrics } from "../../data/repos/metrics.js";
import { businesses } from "../../data/repos/businesses.js";
import { resetTestDb } from "../helpers/testDb.js";
import { query, closePool } from "../../data/pg.js";
import type { Business } from "../../types.js";

const at = (daysAgo: number): string =>
  new Date(Date.UTC(2026, 7, 9) - daysAgo * 86_400_000).toISOString();

describe("metrics store", () => {
  let alpha: Business;
  let beta: Business;

  beforeEach(async () => {
    await resetTestDb();
    alpha = await businesses.create({ name: "Alpha", slug: "alpha" });
    beta = await businesses.create({ name: "Beta", slug: "beta" });
  });

  afterAll(async () => {
    await closePool();
  });

  it("records and reads back a point", async () => {
    await metrics.record(alpha.id, [
      { source: "ga4", metric: "visitors", value: 812, at: at(1) },
    ]);

    const latest = await metrics.latest(alpha.id, "ga4", "visitors");
    expect(latest?.value).toBe(812);
    expect(latest?.source).toBe("ga4");
  });

  it("records nothing without failing when given an empty batch", async () => {
    // An ingest cycle that legitimately found no data must not throw — that
    // would turn a quiet day into an alert.
    await expect(metrics.record(alpha.id, [])).resolves.toBeUndefined();
  });

  it("never returns another business's metrics", async () => {
    await metrics.record(alpha.id, [{ source: "ga4", metric: "visitors", value: 812, at: at(1) }]);
    await metrics.record(beta.id, [{ source: "ga4", metric: "visitors", value: 99, at: at(1) }]);

    expect((await metrics.latest(alpha.id, "ga4", "visitors"))?.value).toBe(812);
    expect((await metrics.latest(beta.id, "ga4", "visitors"))?.value).toBe(99);
  });

  it("returns null rather than zero when nothing has been measured", async () => {
    // The whole point of the null: "not measured" and "measured as zero" are
    // different facts and the dashboard renders them differently.
    expect(await metrics.latest(alpha.id, "ga4", "visitors")).toBeNull();
  });

  it("latest means most recent by timestamp, not by insertion order", async () => {
    // Backfill arrives out of order routinely — a late GA4 batch must not
    // overwrite a newer reading just by being inserted second.
    await metrics.record(alpha.id, [{ source: "ga4", metric: "visitors", value: 500, at: at(1) }]);
    await metrics.record(alpha.id, [{ source: "ga4", metric: "visitors", value: 100, at: at(5) }]);

    expect((await metrics.latest(alpha.id, "ga4", "visitors"))?.value).toBe(500);
  });

  it("keeps sources separate instead of merging them", async () => {
    await metrics.record(alpha.id, [
      { source: "ga4", metric: "visitors", value: 800, at: at(1) },
      { source: "cloudflare", metric: "visitors", value: 1160, at: at(1) },
    ]);

    // Same metric, same day, two very different numbers — that gap is the
    // ad-block rate and must survive storage.
    expect((await metrics.latest(alpha.id, "ga4", "visitors"))?.value).toBe(800);
    expect((await metrics.latest(alpha.id, "cloudflare", "visitors"))?.value).toBe(1160);
  });

  it("stores currency alongside an amount", async () => {
    await metrics.record(alpha.id, [
      { source: "woo", metric: "revenue", value: 94_300, currency: "ZAR", at: at(1) },
    ]);

    const latest = await metrics.latest(alpha.id, "woo", "revenue");
    expect(latest?.currency).toBe("ZAR");
    expect(latest?.value).toBe(94_300);
  });

  it("refuses to total an amount across two currencies", async () => {
    await metrics.record(alpha.id, [
      { source: "woo", metric: "revenue", value: 1000, currency: "ZAR", at: at(2) },
      { source: "woo", metric: "revenue", value: 50, currency: "USD", at: at(1) },
    ]);

    // Returning 1050 of nothing in particular is the failure this guards.
    const totals = await metrics.totalByCurrency(alpha.id, "woo", "revenue", at(7));
    expect(totals).toEqual([
      { currency: "USD", total: 50 },
      { currency: "ZAR", total: 1000 },
    ]);
  });

  it("sums a plain count over a window", async () => {
    await metrics.record(alpha.id, [
      { source: "gsc", metric: "impressions", value: 100, at: at(1) },
      { source: "gsc", metric: "impressions", value: 250, at: at(2) },
      // Outside the window — must not be counted.
      { source: "gsc", metric: "impressions", value: 9999, at: at(30) },
    ]);

    expect(await metrics.total(alpha.id, "gsc", "impressions", at(7))).toBe(350);
  });

  it("returns a series oldest-first for charting", async () => {
    await metrics.record(alpha.id, [
      { source: "ga4", metric: "visitors", value: 3, at: at(1) },
      { source: "ga4", metric: "visitors", value: 1, at: at(3) },
      { source: "ga4", metric: "visitors", value: 2, at: at(2) },
    ]);

    const series = await metrics.series(alpha.id, "ga4", "visitors", at(7));
    expect(series.map((p) => p.value)).toEqual([1, 2, 3]);
  });

  it("keeps dimensions so one narrow table can serve every source", async () => {
    await metrics.record(alpha.id, [
      { source: "gsc", metric: "impressions", value: 40, at: at(1), dimensions: { query: "zanzibar package" } },
    ]);

    const latest = await metrics.latest(alpha.id, "gsc", "impressions");
    expect(latest?.dimensions).toEqual({ query: "zanzibar package" });
  });

  it("re-ingesting the same point does not double count", async () => {
    // Ingest cycles overlap and providers resend. Without this, a restart
    // during a backfill silently inflates every total.
    const point = { source: "ga4" as const, metric: "visitors", value: 812, at: at(1) };
    await metrics.record(alpha.id, [point]);
    await metrics.record(alpha.id, [point]);

    expect(await metrics.total(alpha.id, "ga4", "visitors", at(7))).toBe(812);
  });

  it("re-ingesting a corrected value replaces rather than appends", async () => {
    // GA4 restates recent days. The correction is the truth, not an addition.
    await metrics.record(alpha.id, [{ source: "ga4", metric: "visitors", value: 800, at: at(1) }]);
    await metrics.record(alpha.id, [{ source: "ga4", metric: "visitors", value: 815, at: at(1) }]);

    expect(await metrics.total(alpha.id, "ga4", "visitors", at(7))).toBe(815);
  });

  it("deleting a business removes its metrics", async () => {
    await metrics.record(alpha.id, [{ source: "ga4", metric: "visitors", value: 812, at: at(1) }]);
    await query("DELETE FROM businesses WHERE id = $1", [alpha.id]);

    expect(await query("SELECT id FROM metrics WHERE business_id = $1", [alpha.id])).toHaveLength(0);
  });
});
