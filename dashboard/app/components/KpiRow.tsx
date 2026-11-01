"use client";
import type { ReactNode } from "react";
import type { Kpi } from "../lib/api";
import { useCountUp, useChanged } from "../lib/useCountUp";
import { Delta } from "./primitives";
import { IconUsers, IconCash, IconStar, IconChart, IconEye } from "./icons";
import { KpiMenu } from "./KpiMenu";

const ACCENTS = ["var(--p1)", "var(--p3)", "var(--p2)", "var(--p5)"];

/** Pick an icon from the label; purely decorative. */
function iconFor(label: string): ReactNode {
  const l = label.toLowerCase();
  const p = { width: 16, height: 16 };
  if (l.includes("revenue") || l.includes("spend") || l.includes("budget")) return <IconCash {...p} />;
  if (l.includes("rating") || l.includes("review")) return <IconStar {...p} />;
  if (l.includes("contact") || l.includes("lead") || l.includes("customer")) return <IconUsers {...p} />;
  if (l.includes("visit") || l.includes("reach") || l.includes("impression")) return <IconEye {...p} />;
  return <IconChart {...p} />;
}

function Tile({ kpi, index }: { kpi: Kpi; index: number }) {
  const decimals = kpi.unit === "percent" ? 1 : kpi.label.toLowerCase().includes("rating") ? 2 : 0;
  // Hooks cannot run conditionally, so the count-up always runs and is simply
  // not rendered when there is nothing measured to count up to.
  const num = useCountUp(kpi.value ?? 0, 600, decimals);
  const changed = useChanged(kpi.value);
  const measured = kpi.value !== null;
  // Every business here is ZAR.
  const prefix = kpi.unit === "currency" ? "R" : "";
  const suffix = kpi.unit === "percent" ? "%" : "";
  const accent = ACCENTS[index % ACCENTS.length];

  return (
    <div
      className={`kpi card-hover ${measured ? "" : "dormant"}`}
      style={{ ["--kpi-accent" as string]: accent }}
    >
      <div className="kpi-head">
        <span className="kpi-icon" aria-hidden>{iconFor(kpi.label)}</span>
        <span className="kpi-label" title={kpi.label}>{kpi.label}</span>
        <span style={{ marginLeft: "auto" }}>
          <KpiMenu label={kpi.label}>
            {measured
              ? "Measured from a connected source. The change pill appears only when the source reports one."
              : kpi.awaiting ?? "No source is connected for this number yet."}
          </KpiMenu>
        </span>
      </div>
      <div
        className={`kpi-value ${measured ? "" : "empty"} ${changed ? "value-changed" : ""}`}
        aria-label={measured ? `${kpi.label}: ${prefix}${kpi.value}${suffix}` : `${kpi.label}: not measured`}
      >
        {measured ? `${prefix}${num}${suffix}` : "Not measured"}
      </div>
      <div className="kpi-foot">
        {measured ? <Delta delta={kpi.delta} /> : null}
        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {measured ? "Measured" : kpi.awaiting ?? "Not measured yet"}
        </span>
      </div>
    </div>
  );
}

export function KpiRow({ kpis }: { kpis: Kpi[] }) {
  return (
    <div className="kpi-grid">
      {kpis.slice(0, 4).map((k, i) => <Tile key={k.label} kpi={k} index={i} />)}
    </div>
  );
}
