/**
 * Analytics — aggregates the CRM Database + provider insights into the numbers
 * the Analytics Dashboard renders.
 */
import { db } from "./db.js";
import { providers, providerStatuses } from "../providers/index.js";
import { queue } from "../core/queue/taskQueue.js";
import { memory } from "../core/memory/vectorStore.js";

export interface Kpi {
  label: string;
  value: number;
  unit: "count" | "currency" | "percent";
  delta?: number; // vs previous period, as a fraction
}

export interface AnalyticsSnapshot {
  generatedAt: string;
  kpis: Kpi[];
  funnel: { stage: string; count: number }[];
  channels: { key: string; name: string; layer: string; mode: string; metric: number }[];
  taskStats: Record<string, number>;
  memorySize: number;
  liveProviders: number;
  totalProviders: number;
}

export async function snapshot(): Promise<AnalyticsSnapshot> {
  const [contacts, reviews, campaigns, drafts] = await Promise.all([
    db.listContacts(),
    db.listReviews(),
    db.listCampaigns(),
    db.listDrafts(),
  ]);

  const statuses = providerStatuses();
  const live = statuses.filter((s) => s.mode === "live").length;

  // Pull a few provider metrics for the channel strip (mock-safe).
  const [fb, ig, ga] = await Promise.all([
    providers.meta.insights(),
    providers.instagram.insights(),
    providers.metaAds.stats(),
  ]);

  const avgRating =
    reviews.length > 0
      ? reviews.reduce((s, r) => s + r.rating, 0) / reviews.length
      : 0;

  const kpis: Kpi[] = [
    { label: "Total Contacts", value: contacts.length, unit: "count", delta: 0.12 },
    {
      label: "Customers",
      value: contacts.filter((c) => c.stage === "customer").length,
      unit: "count",
      delta: 0.08,
    },
    { label: "Avg Review Rating", value: Number(avgRating.toFixed(2)), unit: "count", delta: 0.03 },
    { label: "Active Campaigns", value: campaigns.filter((c) => c.status === "active").length, unit: "count" },
    { label: "Content Drafts", value: drafts.length, unit: "count", delta: 0.25 },
    {
      label: "Ad Spend (30d)",
      value: (ga.data as { spend?: number } | null)?.spend ?? 0,
      unit: "currency",
      delta: -0.05,
    },
  ];

  const funnel = (["lead", "prospect", "customer", "churned"] as const).map((stage) => ({
    stage,
    count: contacts.filter((c) => c.stage === stage).length,
  }));

  const channels = [
    { key: "meta", name: "Meta", layer: "social", mode: fb.mode, metric: (fb.data as { followers?: number } | null)?.followers ?? 0 },
    { key: "instagram", name: "Instagram", layer: "social", mode: ig.mode, metric: (ig.data as { followers?: number } | null)?.followers ?? 0 },
    ...statuses
      .filter((s) => !["meta", "instagram"].includes(s.key))
      .map((s) => ({ key: s.key, name: s.name, layer: s.layer, mode: s.mode, metric: 0 })),
  ];

  return {
    generatedAt: new Date().toISOString(),
    kpis,
    funnel,
    channels,
    taskStats: queue.stats(),
    memorySize: memory.size(),
    liveProviders: live,
    totalProviders: statuses.length,
  };
}
