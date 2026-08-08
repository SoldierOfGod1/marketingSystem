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
import { useCountUp } from "./bits";
import { BUSINESS_BY_SLUG, type BusinessSlug } from "../../lib/businesses";

interface Tile {
  key: string;
  label: string;
  accent: string;
  tint: string;
  /** Present only when a real source backs this tile. */
  value?: number;
  /** Formats the live value. Defaults to a plain locale string. */
  format?: (n: number) => string;
  note?: string;
  /** Which source has to be connected before this tile can say anything. */
  awaiting?: string;
}

function buildTiles(scoped: { primaryMetricLabel: string } | null, published: number, pending: number): Tile[] {
  return [
    {
      key: "visitors",
      label: "Visitors",
      accent: "var(--p1)",
      tint: "var(--tint-sky)",
      awaiting: "Connect GA4",
    },
    {
      key: "primary",
      label: scoped ? scoped.primaryMetricLabel : "Bookings · leads · orders",
      accent: "var(--p2)",
      tint: "var(--tint-mint)",
      awaiting: "Connect GA4 + WooCommerce",
    },
    {
      key: "revenue",
      label: "Revenue",
      accent: "var(--p6)",
      tint: "var(--tint-mint)",
      awaiting: "Connect WooCommerce",
    },
    {
      key: "search",
      label: "Search impressions",
      accent: "var(--p5)",
      tint: "var(--tint-lav)",
      awaiting: "Connect Search Console",
    },
    {
      key: "published",
      label: "Published",
      accent: "var(--p3)",
      tint: "var(--tint-lav)",
      value: published,
      note: pending > 0 ? `${pending} still waiting on you` : "queue clear",
    },
    {
      key: "gap",
      label: "Ad-block gap",
      accent: "var(--p4)",
      tint: "var(--tint-grey)",
      awaiting: "Connect Cloudflare",
    },
  ];
}

function TileCard({ tile, index }: { tile: Tile; index: number }) {
  // Hooks cannot be called conditionally, so the count-up always runs; it is
  // simply not rendered for a tile with no source.
  const counted = useCountUp(tile.value ?? 0);
  const live = tile.value !== undefined;

  return (
    <div
      className="panel card-hover fade-in-up"
      style={{
        padding: "16px 18px 14px",
        background: tile.tint,
        borderTop: `2px solid ${tile.accent}`,
        animationDelay: `${index * 55}ms`,
        display: "flex", flexDirection: "column", gap: 6, minHeight: 118,
        // A tile with nothing to say should not compete with one that does.
        opacity: live ? 1 : 0.72,
      }}
    >
      <div className="between" style={{ alignItems: "flex-start" }}>
        <span style={{ fontSize: 12.5, fontWeight: 600, color: "var(--text-2)", lineHeight: 1.3 }}>
          {tile.label}
        </span>
      </div>

      <div
        className="tnum"
        style={{
          fontSize: 30, fontWeight: 700, letterSpacing: "-0.02em", lineHeight: 1.1,
          color: live ? "var(--text)" : "var(--text-2)",
        }}
      >
        {live ? (tile.format ? tile.format(counted) : counted.toLocaleString()) : "—"}
      </div>

      <div className="muted" style={{ fontSize: 11.5, marginTop: "auto", lineHeight: 1.35 }}>
        {live ? tile.note : tile.awaiting}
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
    <div
      className="grid"
      style={{ gridTemplateColumns: "repeat(auto-fit,minmax(178px,1fr))", gap: 14 }}
    >
      {tiles.map((tile, i) => <TileCard key={tile.key} tile={tile} index={i} />)}
    </div>
  );
}
