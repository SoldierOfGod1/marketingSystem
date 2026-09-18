/**
 * Analytics — aggregates the CRM Database + provider insights into the numbers
 * the Analytics Dashboard renders.
 */
import { db } from "./db.js";
import { providers, providerStatuses } from "../providers/index.js";
import { queue } from "../core/queue/taskQueue.js";
import { memory } from "../core/memory/vectorStore.js";
import { metaPageForBusiness } from "../core/socialPages.js";

export interface Kpi {
  label: string;
  /**
   * Null when no connected source can answer this yet. Rendered as an em-dash
   * with `awaiting` beside it, never as a zero — "we have not measured this"
   * and "we measured this and it is zero" are different facts.
   */
  value: number | null;
  unit: "count" | "currency" | "percent";
  /**
   * Change vs the previous period, as a fraction. Only ever set when an actual
   * previous period was computed. It used to be hardcoded here — six constants
   * that claimed growth nobody had measured — which is exactly the kind of
   * number that survives into a decision because it looks like the rest.
   */
  delta?: number;
  /** What has to be connected before `value` can stop being null. */
  awaiting?: string;
}

export interface AnalyticsSnapshot {
  generatedAt: string;
  kpis: Kpi[];
  funnel: { stage: string; count: number }[];
  channels: { key: string; name: string; layer: string; mode: string; metric: number | null }[];
  /** Real weekly buckets derived from CRM records — no invented data. */
  timeseries: { label: string; contacts: number; activity: number; cumulative: number }[];
  /** Real contact-source distribution. */
  bySource: { source: string; count: number }[];
  taskStats: Record<string, number>;
  memorySize: number;
  liveProviders: number;
  totalProviders: number;
}

/** Bucket ISO timestamps into the last `weeks` weekly buckets. */
function weeklyBuckets(dates: string[], weeks = 8): number[] {
  const now = Date.now();
  const wk = 7 * 86_400_000;
  const counts = new Array(weeks).fill(0) as number[];
  for (const d of dates) {
    const age = now - Date.parse(d);
    if (age < 0) continue;
    const idx = weeks - 1 - Math.floor(age / wk);
    if (idx >= 0 && idx < weeks) counts[idx] = (counts[idx] ?? 0) + 1;
  }
  return counts;
}

export async function snapshot(businessId: string): Promise<AnalyticsSnapshot> {
  const [contacts, reviews, campaigns, drafts, events] = await Promise.all([
    db.listContacts(businessId),
    db.listReviews(businessId),
    db.listCampaigns(businessId),
    db.listDrafts(businessId),
    db.listEvents(businessId, 500),
  ]);

  const statuses = providerStatuses();
  const live = statuses.filter((s) => s.mode === "live").length;

  // Pull a few provider metrics for the channel strip (mock-safe).
  const [fb, ig, ga] = await Promise.all([
    metaPageForBusiness(businessId).then((page) => providers.meta.insights(page)),
    providers.instagram.insights(),
    providers.metaAds.stats(),
  ]);

  const avgRating =
    reviews.length > 0
      ? reviews.reduce((s, r) => s + r.rating, 0) / reviews.length
      : 0;

  /** A mock adapter's output is not a measurement. Only live numbers count. */
  const liveOnly = (result: { mode: string }, value: number | undefined): number | null =>
    result.mode === "live" ? value ?? 0 : null;

  const kpis: Kpi[] = [
    // These four are counted from rows this system actually holds, so they are
    // true the moment there is anything to count.
    { label: "Total Contacts", value: contacts.length, unit: "count" },
    { label: "Customers", value: contacts.filter((c) => c.stage === "customer").length, unit: "count" },
    { label: "Avg Review Rating", value: reviews.length > 0 ? Number(avgRating.toFixed(2)) : null, unit: "count", awaiting: "No reviews synced yet" },
    { label: "Active Campaigns", value: campaigns.filter((c) => c.status === "active").length, unit: "count" },
    { label: "Content Drafts", value: drafts.length, unit: "count" },
    {
      label: "Ad Spend (30d)",
      value: liveOnly(ga, (ga.data as { spend?: number } | null)?.spend),
      unit: "currency",
      awaiting: "Connect Meta Ads",
    },
  ];

  const funnel = (["lead", "prospect", "customer", "churned"] as const).map((stage) => ({
    stage,
    count: contacts.filter((c) => c.stage === stage).length,
  }));

  // A follower count from a mock adapter is invented, so it is reported as null
  // rather than as a number the strip would happily draw a bar for.
  const channels = [
    { key: "meta", name: "Meta", layer: "social", mode: fb.mode, metric: liveOnly(fb, (fb.data as { followers?: number } | null)?.followers) },
    { key: "instagram", name: "Instagram", layer: "social", mode: ig.mode, metric: liveOnly(ig, (ig.data as { followers?: number } | null)?.followers) },
    ...statuses
      .filter((s) => !["meta", "instagram"].includes(s.key))
      .map((s) => ({ key: s.key, name: s.name, layer: s.layer, mode: s.mode, metric: null })),
  ];

  // Real weekly time-series from CRM records.
  const WEEKS = 8;
  const contactBuckets = weeklyBuckets(contacts.map((c) => c.createdAt), WEEKS);
  const activityBuckets = weeklyBuckets(events.map((e) => e.at), WEEKS);
  let running = 0;
  const timeseries = contactBuckets.map((count, i) => {
    running += count;
    return {
      label: `W${i + 1}`,
      contacts: count,
      activity: activityBuckets[i] ?? 0,
      cumulative: running,
    };
  });

  // Real contact-source distribution.
  const sourceMap = new Map<string, number>();
  for (const c of contacts) sourceMap.set(c.source, (sourceMap.get(c.source) ?? 0) + 1);
  const bySource = [...sourceMap.entries()]
    .map(([source, count]) => ({ source, count }))
    .sort((a, b) => b.count - a.count);

  return {
    generatedAt: new Date().toISOString(),
    kpis,
    funnel,
    channels,
    timeseries,
    bySource,
    taskStats: queue.stats(),
    memorySize: memory.size(),
    liveProviders: live,
    totalProviders: statuses.length,
  };
}
