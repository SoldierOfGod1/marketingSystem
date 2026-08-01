"use client";
/**
 * The top KPI row. In "all" mode it sums the portfolio; scoped to one business it
 * shows that business's own numbers with the metric renamed to what that business
 * actually sells (bookings vs leads vs orders).
 */
import { Sparkline, DeltaPill, useCountUp } from "./bits";
import {
  BUSINESS_BY_SLUG, blockRate, compact, zar,
  type Business, type BusinessMetrics, type BusinessSlug,
} from "../../lib/businesses";

interface Tile {
  key: string;
  label: string;
  value: string;
  raw: number;
  delta?: number;
  accent: string;
  tint: string;
  series?: readonly number[];
  note?: string;
  /** Down is good for this metric (e.g. ad-block gap). */
  invert?: boolean;
}

function sum(list: readonly BusinessMetrics[], pick: (m: BusinessMetrics) => number): number {
  return list.reduce((total, m) => total + pick(m), 0);
}

/** Weighted so a big business's growth isn't drowned out by a small one's. */
function weightedDelta(
  list: readonly BusinessMetrics[],
  value: (m: BusinessMetrics) => number,
  delta: (m: BusinessMetrics) => number,
): number {
  const total = sum(list, value);
  if (!total) return 0;
  return list.reduce((acc, m) => acc + delta(m) * (value(m) / total), 0);
}

function buildTiles(list: readonly BusinessMetrics[], scoped: Business | null): Tile[] {
  const merged = list[0]?.series.map((_, i) => sum(list, (m) => m.series[i] ?? 0)) ?? [];
  const gap = sum(list, (m) => m.visitorsUnblocked) - sum(list, (m) => m.visitors);
  const gapRate = list.length === 1 ? blockRate(list[0]) : gap / Math.max(1, sum(list, (m) => m.visitorsUnblocked));

  const primaryLabel = scoped ? scoped.primaryMetricLabel : "Bookings · leads · orders";

  return [
    {
      key: "visitors",
      label: "Visitors",
      value: compact(sum(list, (m) => m.visitors)),
      raw: sum(list, (m) => m.visitors),
      delta: weightedDelta(list, (m) => m.visitors, (m) => m.visitorsDelta),
      accent: "var(--p1)",
      tint: "var(--tint-sky)",
      series: merged,
      note: `${compact(sum(list, (m) => m.visitorsUnblocked))} counted by Cloudflare`,
    },
    {
      key: "primary",
      label: primaryLabel,
      value: sum(list, (m) => m.primary).toLocaleString(),
      raw: sum(list, (m) => m.primary),
      delta: weightedDelta(list, (m) => m.primary, (m) => m.primaryDelta),
      accent: "var(--p2)",
      tint: "var(--tint-mint)",
      note: scoped ? undefined : "three different things, deliberately not averaged",
    },
    {
      key: "revenue",
      label: "Revenue",
      value: zar(sum(list, (m) => m.revenue)),
      raw: sum(list, (m) => m.revenue),
      delta: weightedDelta(list, (m) => m.revenue, (m) => m.revenueDelta),
      accent: "var(--p6)",
      tint: "var(--tint-mint)",
      note: "ZAR only — never summed across currencies",
    },
    {
      key: "search",
      label: "Search impressions",
      value: compact(sum(list, (m) => m.searchImpressions)),
      raw: sum(list, (m) => m.searchImpressions),
      accent: "var(--p5)",
      tint: "var(--tint-lav)",
      note: "how often you appeared in Google",
    },
    {
      key: "published",
      label: "Published",
      value: sum(list, (m) => m.published).toLocaleString(),
      raw: sum(list, (m) => m.published),
      accent: "var(--p3)",
      tint: "var(--tint-lav)",
      note: `${sum(list, (m) => m.pendingApproval)} still waiting on you`,
    },
    {
      key: "gap",
      label: "Ad-block gap",
      value: Math.round(gapRate * 100) + "%",
      raw: Math.round(gapRate * 100),
      accent: "var(--p4)",
      tint: "var(--tint-grey)",
      invert: true,
      note: "share of visitors Google never sees",
    },
  ];
}

function TileCard({ tile, index }: { tile: Tile; index: number }) {
  const counted = useCountUp(tile.raw);
  // Re-render the formatted string against the animating number where it is safe to do so.
  const display = tile.key === "revenue"
    ? zar(counted)
    : tile.key === "gap"
      ? counted + "%"
      : tile.raw >= 10_000 ? compact(counted) : counted.toLocaleString();

  return (
    <div
      className="panel card-hover fade-in-up"
      style={{
        padding: "16px 18px 14px",
        background: tile.tint,
        borderTop: `2px solid ${tile.accent}`,
        animationDelay: `${index * 55}ms`,
        display: "flex", flexDirection: "column", gap: 6, minHeight: 118,
      }}
    >
      <div className="between" style={{ alignItems: "flex-start" }}>
        <span style={{ fontSize: 12.5, fontWeight: 600, color: "var(--text-2)", lineHeight: 1.3 }}>{tile.label}</span>
        {tile.delta !== undefined && <DeltaPill delta={tile.delta} invert={tile.invert} />}
      </div>

      <div className="tnum" style={{ fontSize: 30, fontWeight: 700, letterSpacing: "-0.02em", lineHeight: 1.1 }}>
        {display}
      </div>

      {tile.series ? (
        <div style={{ marginTop: "auto" }}>
          <Sparkline points={tile.series} color={tile.accent} width={160} height={30} />
        </div>
      ) : (
        tile.note && (
          <div className="muted" style={{ fontSize: 11.5, marginTop: "auto", lineHeight: 1.35 }}>{tile.note}</div>
        )
      )}
    </div>
  );
}

export function RollupRow({
  metrics, scope,
}: {
  metrics: readonly BusinessMetrics[]; scope: BusinessSlug | "all";
}) {
  const list = scope === "all" ? metrics : metrics.filter((m) => m.slug === scope);
  const scoped = scope === "all" ? null : BUSINESS_BY_SLUG[scope];
  const tiles = buildTiles(list, scoped);

  return (
    <div
      className="grid"
      style={{ gridTemplateColumns: "repeat(auto-fit,minmax(178px,1fr))", gap: 14 }}
    >
      {tiles.map((tile, i) => <TileCard key={tile.key} tile={tile} index={i} />)}
    </div>
  );
}
