"use client";
import type { Kpi } from "../lib/api";
import { useCountUp } from "../lib/useCountUp";
import { Delta } from "./primitives";

// Tints echo the reference: lavender / grey / grey / sky, cycling.
const TINTS = ["--tint-lav", "--tint-grey", "--tint-grey", "--tint-sky", "--tint-mint", "--tint-grey"];

function Tile({ kpi, index }: { kpi: Kpi; index: number }) {
  const decimals = kpi.unit === "percent" ? 1 : kpi.label.toLowerCase().includes("rating") ? 2 : 0;
  const num = useCountUp(kpi.value, 850, decimals);
  const prefix = kpi.unit === "currency" ? "$" : "";
  const suffix = kpi.unit === "percent" ? "%" : "";
  return (
    <div
      className="card-hover fade-in-up"
      style={{
        background: `var(${TINTS[index % TINTS.length]})`,
        border: "1px solid var(--border)", borderRadius: 16, padding: "18px 20px",
        animationDelay: `${index * 55}ms`,
      }}
    >
      <div style={{ fontSize: 13, fontWeight: 600, color: "var(--text-2)", marginBottom: 12 }}>{kpi.label}</div>
      <div className="between">
        <span className="tnum" style={{ fontSize: 26, fontWeight: 700, letterSpacing: "-0.02em" }}>
          {prefix}{num}{suffix}
        </span>
        <Delta delta={kpi.delta} />
      </div>
    </div>
  );
}

export function KpiRow({ kpis }: { kpis: Kpi[] }) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: 18 }}>
      {kpis.slice(0, 4).map((k, i) => <Tile key={k.label} kpi={k} index={i} />)}
    </div>
  );
}
