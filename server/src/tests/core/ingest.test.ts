/**
 * The metric ingest cycle.
 *
 * This is the loop that decides whether the dashboard shows a real number or
 * nothing at all, so what it must never do is more interesting than what it
 * does: never invent a value, never let one business's broken connection cost
 * another its numbers, and never turn a quiet day into an error.
 *
 * The Google adapters are stubbed here. Their own HTTP behaviour is not what is
 * under test — the wiring between "a business is connected" and "rows land in
 * the metrics table" is.
 */
import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import { ingestBusiness, ingestAll } from "../../core/ingest.js";
import { serialiseGa4Secret, serialiseGscSecret } from "../../providers/analytics/connection.js";
import { providers } from "../../providers/index.js";
import { credentials } from "../../data/repos/credentials.js";
import { businesses } from "../../data/repos/businesses.js";
import { metrics } from "../../data/repos/metrics.js";
import { resetTestDb } from "../helpers/testDb.js";
import { closePool } from "../../data/pg.js";
import type { Business, ProviderResult } from "../../types.js";
import type { MetricPoint } from "../../data/repos/metrics.js";

const REFRESH = "1//0gRefreshToken";
const SINCE = "2000-01-01T00:00:00.000Z";

/** A provider result shaped like the real thing, without the network. */
function result(data: MetricPoint[], mode: "live" | "mock" = "live"): ProviderResult<MetricPoint[]> {
  return {
    ok: true, provider: "stub", action: "stub", mode, data,
    error: null, latencyMs: 1, at: new Date().toISOString(),
  };
}

function failure(error: string): ProviderResult<MetricPoint[]> {
  return {
    ok: false, provider: "stub", action: "stub", mode: "live", data: null,
    error, latencyMs: 1, at: new Date().toISOString(),
  };
}

const day = (d: string): string => `2026-08-${d}T00:00:00.000Z`;

describe("metric ingest", () => {
  let alpha: Business;
  let beta: Business;

  beforeEach(async () => {
    await resetTestDb();
    vi.restoreAllMocks();
    alpha = await businesses.create({ name: "Alpha", slug: "alpha" });
    beta = await businesses.create({ name: "Beta", slug: "beta" });
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    await closePool();
  });

  /** Connect a business to both Google sources. */
  async function connectGoogle(business: Business): Promise<void> {
    await credentials.put(
      business.id, "ga4", serialiseGa4Secret({ propertyId: "480123456", refreshToken: REFRESH }),
    );
    await credentials.put(
      business.id, "searchConsole", serialiseGscSecret({ siteUrl: "sc-domain:alpha.co.za", refreshToken: REFRESH }),
    );
  }

  it("records what the adapters return", async () => {
    await connectGoogle(alpha);
    vi.spyOn(providers.ga4, "fetchDailyTraffic").mockResolvedValue(
      result([{ source: "ga4", metric: "visitors", value: 412, at: day("10") }]),
    );
    vi.spyOn(providers.ga4, "fetchConversions").mockResolvedValue(result([]));
    vi.spyOn(providers.searchConsole, "fetchDailyPerformance").mockResolvedValue(
      result([{ source: "gsc", metric: "clicks", value: 37, at: day("10") }]),
    );
    vi.spyOn(providers.searchConsole, "fetchTopQueries").mockResolvedValue(result([]));

    const summary = await ingestBusiness(alpha.id);

    expect(summary.recorded).toBe(2);
    expect(summary.failures).toEqual([]);
    expect(await metrics.total(alpha.id, "ga4", "visitors", SINCE)).toBe(412);
    expect(await metrics.total(alpha.id, "gsc", "clicks", SINCE)).toBe(37);
  });

  /**
   * The day-one state for all three businesses. It is not an error and must not
   * be logged as one, or the first week of operation is a wall of false alarms.
   */
  it("a business with no Google connection ingests nothing and reports no failure", async () => {
    const summary = await ingestBusiness(alpha.id);

    expect(summary.recorded).toBe(0);
    expect(summary.failures).toEqual([]);
    expect(summary.sources.ga4).toBe("not-connected");
    expect(summary.sources.gsc).toBe("not-connected");
  });

  /**
   * The load-bearing isolation property, at the ingest layer. Two businesses
   * connected to two different Google properties must not pool their numbers.
   */
  it("keeps each business's measurements to itself", async () => {
    await connectGoogle(alpha);
    await connectGoogle(beta);
    vi.spyOn(providers.ga4, "fetchDailyTraffic").mockResolvedValue(
      result([{ source: "ga4", metric: "visitors", value: 100, at: day("10") }]),
    );
    vi.spyOn(providers.ga4, "fetchConversions").mockResolvedValue(result([]));
    vi.spyOn(providers.searchConsole, "fetchDailyPerformance").mockResolvedValue(result([]));
    vi.spyOn(providers.searchConsole, "fetchTopQueries").mockResolvedValue(result([]));

    await ingestBusiness(alpha.id);

    expect(await metrics.total(alpha.id, "ga4", "visitors", SINCE)).toBe(100);
    expect(await metrics.total(beta.id, "ga4", "visitors", SINCE)).toBeNull();
  });

  /**
   * One dead source must not take the healthy one down with it. A quota-limited
   * GA4 and a working Search Console is an ordinary Tuesday.
   */
  it("records the source that worked when the other fails", async () => {
    await connectGoogle(alpha);
    vi.spyOn(providers.ga4, "fetchDailyTraffic").mockResolvedValue(failure("GA4 quota exhausted"));
    vi.spyOn(providers.ga4, "fetchConversions").mockResolvedValue(failure("GA4 quota exhausted"));
    vi.spyOn(providers.searchConsole, "fetchDailyPerformance").mockResolvedValue(
      result([{ source: "gsc", metric: "clicks", value: 9, at: day("11") }]),
    );
    vi.spyOn(providers.searchConsole, "fetchTopQueries").mockResolvedValue(result([]));

    const summary = await ingestBusiness(alpha.id);

    expect(await metrics.total(alpha.id, "gsc", "clicks", SINCE)).toBe(9);
    expect(summary.failures.map((f) => f.source)).toContain("ga4");
    expect(summary.sources.gsc).toBe("live");
  });

  /**
   * An adapter that throws rather than returning ok:false — the case the
   * `call()` wrapper is supposed to prevent, tested anyway because ingest runs
   * unattended and a thrown error here would abort every later business.
   */
  it("survives an adapter that throws", async () => {
    await connectGoogle(alpha);
    vi.spyOn(providers.ga4, "fetchDailyTraffic").mockRejectedValue(new Error("socket hang up"));
    vi.spyOn(providers.ga4, "fetchConversions").mockResolvedValue(result([]));
    vi.spyOn(providers.searchConsole, "fetchDailyPerformance").mockResolvedValue(result([]));
    vi.spyOn(providers.searchConsole, "fetchTopQueries").mockResolvedValue(result([]));

    const summary = await ingestBusiness(alpha.id);

    expect(summary.failures.map((f) => f.source)).toContain("ga4");
    expect(summary.recorded).toBe(0);
  });

  /**
   * GA4 restates recent days for up to 48 hours. Re-ingesting must replace the
   * value, never add to it — an inflated total looks like growth, which is a
   * worse failure than a missing one.
   */
  it("re-ingesting a restated day replaces the value rather than doubling it", async () => {
    await connectGoogle(alpha);
    vi.spyOn(providers.ga4, "fetchConversions").mockResolvedValue(result([]));
    vi.spyOn(providers.searchConsole, "fetchDailyPerformance").mockResolvedValue(result([]));
    vi.spyOn(providers.searchConsole, "fetchTopQueries").mockResolvedValue(result([]));

    const traffic = vi.spyOn(providers.ga4, "fetchDailyTraffic");
    traffic.mockResolvedValue(result([{ source: "ga4", metric: "visitors", value: 400, at: day("12") }]));
    await ingestBusiness(alpha.id);

    traffic.mockResolvedValue(result([{ source: "ga4", metric: "visitors", value: 437, at: day("12") }]));
    await ingestBusiness(alpha.id);

    expect(await metrics.total(alpha.id, "ga4", "visitors", SINCE)).toBe(437);
  });

  /**
   * A business whose stored connection is corrupt is "not connected" as far as
   * ingest is concerned — the vault layer already logged why. What matters here
   * is that the cycle continues to the next business.
   */
  it("a broken connection on one business does not stop the others", async () => {
    await credentials.put(alpha.id, "ga4", "not-json-at-all");
    await connectGoogle(beta);
    vi.spyOn(providers.ga4, "fetchDailyTraffic").mockResolvedValue(
      result([{ source: "ga4", metric: "visitors", value: 55, at: day("13") }]),
    );
    vi.spyOn(providers.ga4, "fetchConversions").mockResolvedValue(result([]));
    vi.spyOn(providers.searchConsole, "fetchDailyPerformance").mockResolvedValue(result([]));
    vi.spyOn(providers.searchConsole, "fetchTopQueries").mockResolvedValue(result([]));

    const summaries = await ingestAll();

    expect(summaries).toHaveLength(2);
    expect(await metrics.total(alpha.id, "ga4", "visitors", SINCE)).toBeNull();
    expect(await metrics.total(beta.id, "ga4", "visitors", SINCE)).toBe(55);
  });

  /**
   * Mock output is not a measurement. An unconnected business running against
   * the deterministic mock must leave the table empty rather than fill the
   * dashboard with numbers nobody measured — the rule the earlier
   * "stop reporting mock output" fix established.
   */
  it("never stores mock output as a measurement", async () => {
    await connectGoogle(alpha);
    vi.spyOn(providers.ga4, "fetchDailyTraffic").mockResolvedValue(
      result([{ source: "ga4", metric: "visitors", value: 999, at: day("14") }], "mock"),
    );
    vi.spyOn(providers.ga4, "fetchConversions").mockResolvedValue(result([], "mock"));
    vi.spyOn(providers.searchConsole, "fetchDailyPerformance").mockResolvedValue(result([], "mock"));
    vi.spyOn(providers.searchConsole, "fetchTopQueries").mockResolvedValue(result([], "mock"));

    const summary = await ingestBusiness(alpha.id);

    expect(summary.recorded).toBe(0);
    expect(await metrics.total(alpha.id, "ga4", "visitors", SINCE)).toBeNull();
  });
});
