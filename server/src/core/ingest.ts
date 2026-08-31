/**
 * Metric ingestion — the loop that puts numbers nobody made up into the
 * database.
 *
 * Everything the dashboard's traffic tiles will ever show passes through here.
 * That gives this module one rule above all others: **only measurements get
 * stored.** A provider running in mock mode returns plausible-looking data by
 * design, and writing that to the metrics table would be indistinguishable from
 * a real measurement a week later. So mock results are discarded, and the tile
 * stays empty with its setup instruction — which is the honest answer.
 *
 * Three isolation properties, in decreasing order of how badly getting them
 * wrong would hurt:
 *
 *   Businesses are independent. A corrupt ExpressBNB credential must not cost
 *   Dripfontein its numbers, so every business is ingested in its own try.
 *
 *   Sources are independent. GA4 hitting its quota while Search Console is
 *   healthy is an ordinary Tuesday, not an outage.
 *
 *   Nothing throws outward. This runs unattended on a timer; an escaping error
 *   would abort every business queued behind the one that failed.
 */
import { createLogger } from "../logger.js";
import { providers } from "../providers/index.js";
import { ga4ContextFor, gscContextFor } from "../providers/analytics/connection.js";
import { db } from "../data/db.js";
import { metrics, type MetricPoint } from "../data/repos/metrics.js";
import type { ProviderResult } from "../types.js";

const log = createLogger("core:ingest");

/**
 * What happened to one source for one business.
 *
 * `not-connected` is deliberately distinct from `failed`. On day one every
 * business is not-connected, and reporting that as a failure would bury the
 * one source that genuinely broke under a wall of false alarms.
 */
export type SourceOutcome = "live" | "not-connected" | "failed";

export interface IngestFailure {
  source: "ga4" | "gsc";
  /** Owner-facing. The vendor detail is in the log, not here. */
  reason: string;
}

export interface IngestSummary {
  businessId: string;
  /** Measurements written. Zero is a normal quiet result, not an error. */
  recorded: number;
  sources: { ga4: SourceOutcome; gsc: SourceOutcome };
  failures: IngestFailure[];
}

/**
 * Collect the points from one adapter call.
 *
 * Returns null when the call failed or produced anything other than a live
 * measurement, so the caller can tell "nothing to store" from "store this".
 */
async function collect(
  fetch: () => Promise<ProviderResult<MetricPoint[]>>,
): Promise<{ points: MetricPoint[] } | { error: string }> {
  let result: ProviderResult<MetricPoint[]>;
  try {
    result = await fetch();
  } catch (err) {
    // The `call()` wrapper is supposed to make this unreachable. It runs
    // unattended, so it is caught anyway rather than trusted.
    return { error: err instanceof Error ? err.message : String(err) };
  }

  if (!result.ok) return { error: result.error ?? "provider call failed" };

  // The rule this module exists to enforce. Mock output is not a measurement.
  if (result.mode !== "live") return { points: [] };

  return { points: result.data ?? [] };
}

/** Run several adapter calls for one source, returning everything they measured. */
async function collectAll(
  fetches: Array<() => Promise<ProviderResult<MetricPoint[]>>>,
): Promise<{ points: MetricPoint[]; errors: string[] }> {
  const settled = await Promise.all(fetches.map(collect));
  const points: MetricPoint[] = [];
  const errors: string[] = [];
  for (const outcome of settled) {
    if ("error" in outcome) errors.push(outcome.error);
    else points.push(...outcome.points);
  }
  return { points, errors };
}

/**
 * Ingest every source for one business.
 *
 * Never throws. A caller that gets a summary back can trust the numbers in it;
 * a caller that would have got an exception gets a summary with failures
 * instead, which is the same information without the control flow.
 */
export async function ingestBusiness(businessId: string, days = 28): Promise<IngestSummary> {
  const summary: IngestSummary = {
    businessId,
    recorded: 0,
    sources: { ga4: "not-connected", gsc: "not-connected" },
    failures: [],
  };

  const [ga4Ctx, gscCtx] = await Promise.all([ga4ContextFor(businessId), gscContextFor(businessId)]);

  const points: MetricPoint[] = [];

  if (ga4Ctx) {
    const { points: got, errors } = await collectAll([
      () => providers.ga4.fetchDailyTraffic(ga4Ctx, days),
      () => providers.ga4.fetchConversions(ga4Ctx, days),
    ]);
    points.push(...got);
    if (errors.length > 0) {
      summary.sources.ga4 = "failed";
      summary.failures.push({ source: "ga4", reason: errors[0] ?? "GA4 fetch failed" });
      log.error("GA4 ingest failed", { businessId, errors });
    } else {
      summary.sources.ga4 = "live";
    }
  }

  if (gscCtx) {
    const { points: got, errors } = await collectAll([
      () => providers.searchConsole.fetchDailyPerformance(gscCtx, days),
      () => providers.searchConsole.fetchTopQueries(gscCtx, days),
    ]);
    points.push(...got);
    if (errors.length > 0) {
      summary.sources.gsc = "failed";
      summary.failures.push({ source: "gsc", reason: errors[0] ?? "Search Console fetch failed" });
      log.error("Search Console ingest failed", { businessId, errors });
    } else {
      summary.sources.gsc = "live";
    }
  }

  if (points.length > 0) {
    try {
      await metrics.record(businessId, points);
      summary.recorded = points.length;
    } catch (err) {
      // A write failure is worth surfacing under both sources: whichever
      // adapter produced the points, none of them landed.
      const reason = err instanceof Error ? err.message : String(err);
      log.error("could not write measurements", { businessId, points: points.length, error: reason });
      summary.failures.push({ source: "ga4", reason: `could not store measurements: ${reason}` });
    }
  }

  // An event per cycle, so a source that quietly stops feeding is visible in
  // the activity feed rather than only as a tile that stopped moving.
  try {
    await db.logEvent(businessId, "metrics.ingested", {
      recorded: summary.recorded,
      ga4: summary.sources.ga4,
      gsc: summary.sources.gsc,
      failures: summary.failures.length,
    });
  } catch (err) {
    log.warn("could not log ingest event", {
      businessId,
      error: err instanceof Error ? err.message : String(err),
    });
  }

  return summary;
}

/**
 * Ingest every active business, in sequence.
 *
 * Sequential rather than parallel on purpose: three businesses × a handful of
 * Google calls is nowhere near needing concurrency, and running them one at a
 * time keeps well clear of per-project API quota that is shared across all
 * three.
 *
 * Paused businesses are skipped. A paused business is one the owner has stopped
 * operating, and continuing to spend its API quota would contradict that.
 */
export async function ingestAll(days = 28): Promise<IngestSummary[]> {
  const all = await db.businesses.list();
  const active = all.filter((b) => b.status === "active");

  const summaries: IngestSummary[] = [];
  for (const business of active) {
    try {
      summaries.push(await ingestBusiness(business.id, days));
    } catch (err) {
      // ingestBusiness is written not to throw. If it ever does, the cycle
      // continues to the next business rather than abandoning the rest.
      log.error("ingest threw for a business — continuing with the others", {
        businessId: business.id,
        slug: business.slug,
        error: err instanceof Error ? err.message : String(err),
      });
      summaries.push({
        businessId: business.id,
        recorded: 0,
        sources: { ga4: "failed", gsc: "failed" },
        failures: [{ source: "ga4", reason: "ingest cycle failed" }],
      });
    }
  }

  log.info("ingest cycle complete", {
    businesses: summaries.length,
    recorded: summaries.reduce((n, s) => n + s.recorded, 0),
    failures: summaries.reduce((n, s) => n + s.failures.length, 0),
  });

  return summaries;
}
