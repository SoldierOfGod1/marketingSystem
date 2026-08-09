/**
 * Owner Summary Reports — the bottom box of the diagram.
 * Uses the Claude client to turn the analytics snapshot into a plain-English
 * summary a business owner can read in 30 seconds. Mock-safe.
 */
import { complete } from "../core/claude.js";
import { memory } from "../core/memory/vectorStore.js";
import { snapshot, type AnalyticsSnapshot } from "./analytics.js";
import { db } from "./db.js";

const SYSTEM = `You are the marketing operations lead reporting to a small-business owner.
Summarise the week in plain English. Lead with what changed and what to do next.
No jargon. 5 short bullets max, then one recommended action.`;

export interface OwnerReport {
  generatedAt: string;
  headline: string;
  narrative: string;
  metrics: AnalyticsSnapshot["kpis"];
  recommendedAction: string;
  mode: "live" | "mock";
}

export async function generateOwnerReport(businessId: string): Promise<OwnerReport> {
  const snap = await snapshot(businessId);
  // Unmeasured KPIs are named as unmeasured rather than interpolated, which
  // would put the literal "null" in the prompt and invite the model to write a
  // paragraph about a number that does not exist.
  const measured = snap.kpis.filter((k) => k.value !== null);
  const unmeasured = snap.kpis.filter((k) => k.value === null);

  const kpiLines = [
    ...measured.map((k) => `- ${k.label}: ${k.value}${k.unit === "percent" ? "%" : ""}`),
    ...unmeasured.map((k) => `- ${k.label}: not measured yet (${k.awaiting ?? "source not connected"})`),
  ].join("\n");

  const prompt = [
    "This week's marketing numbers:",
    kpiLines,
    "",
    `Funnel: ${snap.funnel.map((f) => `${f.stage}=${f.count}`).join(", ")}`,
    `Live integrations: ${snap.liveProviders}/${snap.totalProviders}`,
    "",
    // Without this the model fills the silence — a summary that infers a trend
    // from a metric marked "not measured yet" is worse than a short summary.
    "Only draw conclusions from numbers given above. Where something is marked",
    "not measured yet, say it is not connected rather than estimating it, and do",
    "not infer trends from a single period.",
    "",
    "Write the owner summary now.",
  ].join("\n");

  const r = await complete({ system: SYSTEM, prompt, maxTokens: 500 });

  const headline =
    snap.kpis[0] && snap.kpis[1]
      ? `${snap.kpis[0].value} contacts • ${snap.kpis[1].value} customers this period`
      : "Weekly marketing summary";

  const report: OwnerReport = {
    generatedAt: new Date().toISOString(),
    headline,
    narrative: r.text,
    metrics: snap.kpis,
    recommendedAction: extractAction(r.text),
    mode: r.mode,
  };

  await memory.add("report", `Owner report: ${headline}`, { kpis: snap.kpis });
  await db.logEvent(businessId, "report.generated", { headline, mode: r.mode });
  return report;
}

/** Pull the last line as the recommended action, else a sensible default. */
function extractAction(text: string): string {
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  const last = lines[lines.length - 1];
  return last && last.length > 8
    ? last.replace(/^recommended action:?/i, "").trim()
    : "Double down on the channel with the best cost-per-lead this week.";
}
