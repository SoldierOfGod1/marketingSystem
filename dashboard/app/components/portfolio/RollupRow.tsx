"use client";
/**
 * The top KPI row.
 *
 * Only two numbers on this page are real today: what you have published and
 * what is waiting for you, both of which come from the approvals table. Every
 * other tile is fed by a data source that is not connected yet — so it says so,
 * and says which one, rather than showing a number nobody measured.
 *
 * That is the whole design rule here: a tile with no source shows an em-dash
 * and the instruction to connect it. A plausible-looking fabricated figure is
 * worse than a blank, because you cannot tell it from a real one.
 */
import type { ReactNode } from "react";
import { useCountUp } from "./bits";
import { KpiMenu } from "../KpiMenu";
import { IconEye, IconCash, IconSearch, IconSend, IconShield, IconChart } from "../icons";
import { BUSINESS_BY_SLUG, type BusinessSlug } from "../../lib/businesses";

interface Tile {
  key: string;
  label: string;
  accent: string;
  icon: ReactNode;
  /** Present only when a real source backs this tile. */
  value?: number;
  /** Formats the live value. Defaults to a plain locale string. */
  format?: (n: number) => string;
  note?: string;
  /** Which source has to be connected before this tile can say anything. */
  awaiting?: string;
}

const ic = { width: 16, height: 16 };

function buildTiles(scoped: { primaryMetricLabel: string } | null, published: number, pending: number): Tile[] {
  return [
    { key: "visitors", label: "Visitors", accent: "var(--p1)", icon: <IconEye {...ic} />, awaiting: "Connect GA4" },
    {
      key: "primary",
      label: scoped ? scoped.primaryMetricLabel : "Bookings · leads · orders · subscribers",
      accent: "var(--p2)",
      icon: <IconChart {...ic} />,
      awaiting: "Connect GA4 + WooCommerce",
    },
    { key: "revenue", label: "Revenue", accent: "var(--p6)", icon: <IconCash {...ic} />, awaiting: "Connect WooCommerce" },
    { key: "search", label: "Search impressions", accent: "var(--p5)", icon: <IconSearch {...ic} />, awaiting: "Connect Search Console" },
    {
      key: "published",
      label: "Published",
      accent: "var(--p3)",
      icon: <IconSend {...ic} />,
      value: published,
      note: pending > 0 ? `${pending} still waiting on you` : "Queue clear",
    },
    { key: "gap", label: "Ad-block gap", accent: "var(--p4)", icon: <IconShield {...ic} />, awaiting: "Connect Cloudflare" },
  ];
}

function TileCard({ tile, index }: { tile: Tile; index: number }) {
  // Hooks cannot be called conditionally, so the count-up always runs; it is
  // simply not rendered for a tile with no source.
  const counted = useCountUp(tile.value ?? 0);
  const live = tile.value !== undefined;

  return (
    <div
      className={`kpi card-hover ${live ? "" : "dormant"}`}
      style={{ ["--kpi-accent" as string]: tile.accent }}
      data-index={index}
    >
      <div className="kpi-head">
        <span className="kpi-icon" aria-hidden>{tile.icon}</span>
        <span className="kpi-label" title={tile.label}>{tile.label}</span>
        <span style={{ marginLeft: "auto" }}>
          <KpiMenu label={tile.label}>
            {live
              ? "Counted from the approval queue: every item you approved that went out."
              : `Nothing measures this yet. ${tile.awaiting} and it fills in on the next sync.`}
          </KpiMenu>
        </span>
      </div>

      <div className={`kpi-value ${live ? "" : "empty"}`}>
        {live ? (tile.format ? tile.format(counted) : counted.toLocaleString()) : "Not connected"}
      </div>

      <div className="kpi-foot">
        {live ? (
          <span>{tile.note}</span>
        ) : (
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6, minWidth: 0 }}>
            <span className="dot" style={{ width: 6, height: 6, background: "var(--amber)" }} />
            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{tile.awaiting}</span>
          </span>
        )}
      </div>
    </div>
  );
}

export function RollupRow({
  scope, published, pending,
}: {
  scope: BusinessSlug | "all";
  /** Approvals that reached `published`. Real. */
  published: number;
  /** Approvals still `pending`. Real. */
  pending: number;
}) {
  const scoped = scope === "all" ? null : BUSINESS_BY_SLUG[scope];
  const tiles = buildTiles(scoped, published, pending);

  return (
    <div className="kpi-grid dense">
      {tiles.map((tile, i) => <TileCard key={tile.key} tile={tile} index={i} />)}
    </div>
  );
}
