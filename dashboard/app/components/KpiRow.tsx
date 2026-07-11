"use client";
import type { Kpi } from "../lib/api";
import { useCountUp } from "../lib/useCountUp";
import { Delta } from "./primitives";

const ACCENT = ["--c2", "--green", "--amber", "--purple", "--teal", "--orange"];

function KpiCard({ kpi, index }: { kpi: Kpi; index: number }) {
  const decimals = kpi.unit === "percent" ? 1 : kpi.label.toLowerCase().includes("rating") ? 2 : 0;
  const num = useCountUp(kpi.value, 850, decimals);
  const color = `var(${ACCENT[index % ACCENT.length]})`;
  const prefix = kpi.unit === "currency" ? "$" : "";
  const suffix = kpi.unit === "percent" ? "%" : "";
  return (
    <div
      className="card card-hover fade-in-up"
      style={{ padding: "18px 20px", borderTop: `2px solid ${color}`, animationDelay: `${index * 60}ms` }}
    >
      <div className="between" style={{ marginBottom: 8 }}>
        <span className="muted" style={{ fontSize: 12.5 }}>{kpi.label}</span>
        <Delta delta={kpi.delta} />
      </div>
      <div className="mono tnum" style={{ fontSize: 32, fontWeight: 800, letterSpacing: "-0.02em", color }}>
        {prefix}{num}{suffix}
      </div>
    </div>
  );
}

export function KpiRow({ kpis }: { kpis: Kpi[] }) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(165px, 1fr))", gap: 14 }}>
      {kpis.map((k, i) => <KpiCard key={k.label} kpi={k} index={i} />)}
    </div>
  );
}
