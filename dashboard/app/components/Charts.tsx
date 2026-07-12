"use client";
import { useEffect, useState } from "react";
import {
  Chart as ChartJS, ArcElement, BarElement, LineElement, PointElement,
  CategoryScale, LinearScale, Filler, Tooltip, Legend,
  type ScriptableContext,
} from "chart.js";
import { Doughnut, Bar, Line } from "react-chartjs-2";
import type { Analytics } from "../lib/api";
import { cssVar } from "../lib/constants";
import { Empty } from "./primitives";

ChartJS.register(ArcElement, BarElement, LineElement, PointElement, CategoryScale, LinearScale, Filler, Tooltip, Legend);

function useColors(themeVersion: number) {
  const [c, setC] = useState({
    p1: "#A8A5F5", p2: "#93E6C0", p3: "#9EC9F5", p4: "#C7BEF7", p5: "#7FE0C4", p6: "#F5C6A8",
    line: "#7A76E8", line2: "#C7CAD1", muted: "#8A909C", border: "#EEF0F3", panel: "#FFFFFF",
  });
  useEffect(() => {
    setC({
      p1: cssVar("--p1"), p2: cssVar("--p2"), p3: cssVar("--p3"), p4: cssVar("--p4"),
      p5: cssVar("--p5"), p6: cssVar("--p6"), line: cssVar("--p-line"), line2: cssVar("--p-line-2"),
      muted: cssVar("--muted"), border: cssVar("--border"), panel: cssVar("--panel"),
    });
  }, [themeVersion]);
  return c;
}

function useMounted() {
  const [m, setM] = useState(false);
  useEffect(() => setM(true), []);
  return m;
}

const hexA = (hex: string, a: number) => {
  const h = hex.replace("#", "");
  const n = h.length === 3 ? h.split("").map((x) => x + x).join("") : h;
  const r = parseInt(n.slice(0, 2), 16), g = parseInt(n.slice(2, 4), 16), b = parseInt(n.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${a})`;
};

const baseOpts = (c: ReturnType<typeof useColors>) => ({
  responsive: true, maintainAspectRatio: false,
  plugins: {
    legend: { display: false },
    tooltip: {
      backgroundColor: c.panel, borderColor: c.border, borderWidth: 1,
      titleColor: cssVar("--text"), bodyColor: c.muted, padding: 10, cornerRadius: 10,
      displayColors: false,
    },
  },
});

/** Total Users-style spline: cumulative contacts (solid) + weekly activity (dashed). */
export function TrendLine({ ts, themeVersion }: { ts?: Analytics["timeseries"]; themeVersion: number }) {
  const c = useColors(themeVersion);
  const mounted = useMounted();
  const series = ts ?? [];
  const total = series.reduce((s, p) => s + p.contacts, 0);
  if (!mounted) return <div style={{ height: 260 }} />;
  if (total === 0) return <Empty icon="📈" title="No history yet" message="Trend builds as contacts and activity accrue." />;

  return (
    <div style={{ height: 260 }}>
      <Line
        data={{
          labels: series.map((p) => p.label),
          datasets: [
            {
              label: "Cumulative contacts",
              data: series.map((p) => p.cumulative),
              borderColor: c.line, borderWidth: 2.5, tension: 0.4,
              pointRadius: 0, pointHoverRadius: 4, pointHoverBackgroundColor: c.line,
              fill: true,
              backgroundColor: (ctx: ScriptableContext<"line">) => {
                const area = ctx.chart.chartArea;
                if (!area) return "transparent";
                const g = ctx.chart.ctx.createLinearGradient(0, area.top, 0, area.bottom);
                g.addColorStop(0, hexA(c.line, 0.18));
                g.addColorStop(1, hexA(c.line, 0));
                return g;
              },
            },
            {
              label: "Weekly activity",
              data: series.map((p) => p.activity),
              borderColor: c.line2, borderWidth: 2, borderDash: [6, 5], tension: 0.4,
              pointRadius: 0, pointHoverRadius: 4, fill: false,
            },
          ],
        }}
        options={{
          ...baseOpts(c),
          interaction: { mode: "index", intersect: false },
          scales: {
            x: { grid: { display: false }, ticks: { color: c.muted, font: { size: 11 } }, border: { display: false } },
            y: { grid: { color: hexA(c.muted, 0.12) }, ticks: { color: c.muted, font: { size: 11 }, maxTicksLimit: 5 }, border: { display: false } },
          },
        }}
      />
    </div>
  );
}

const STAGE_TINT: Record<string, "p1" | "p2" | "p3" | "p4"> = {
  lead: "p3", prospect: "p1", customer: "p2", churned: "p4",
};

export function FunnelDonut({ funnel, themeVersion }: { funnel?: Analytics["funnel"]; themeVersion: number }) {
  const c = useColors(themeVersion);
  const mounted = useMounted();
  const data = (funnel ?? []).filter((f) => f.count > 0);
  const total = data.reduce((s, f) => s + f.count, 0);
  if (!mounted) return <div style={{ height: 200 }} />;
  if (total === 0) return <Empty icon="👥" title="No contacts yet" />;

  return (
    <div style={{ display: "grid", gridTemplateColumns: "150px 1fr", gap: 16, alignItems: "center" }}>
      <div style={{ height: 160 }}>
        <Doughnut
          data={{
            labels: data.map((f) => f.stage),
            datasets: [{
              data: data.map((f) => f.count),
              backgroundColor: data.map((f) => c[STAGE_TINT[f.stage] ?? "p1"]),
              borderColor: c.panel, borderWidth: 3, borderRadius: 6,
            }],
          }}
          options={{ ...baseOpts(c), cutout: "68%" }}
        />
      </div>
      <div className="grid" style={{ gap: 9 }}>
        {data.map((f) => (
          <div key={f.stage} className="between" style={{ fontSize: 13 }}>
            <span className="row" style={{ gap: 8, textTransform: "capitalize" }}>
              <span className="dot" style={{ background: c[STAGE_TINT[f.stage] ?? "p1"] }} />{f.stage}
            </span>
            <span className="tnum muted">{((f.count / total) * 100).toFixed(1)}%</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function SourceBar({ bySource, themeVersion }: { bySource?: Analytics["bySource"]; themeVersion: number }) {
  const c = useColors(themeVersion);
  const mounted = useMounted();
  const data = (bySource ?? []).slice(0, 6);
  const palette = [c.p1, c.p2, c.p3, c.p4, c.p5, c.p6];
  if (!mounted) return <div style={{ height: 220 }} />;
  if (data.length === 0) return <Empty icon="🧭" title="No sources yet" />;

  return (
    <div style={{ height: 220 }}>
      <Bar
        data={{
          labels: data.map((s) => s.source),
          datasets: [{
            data: data.map((s) => s.count),
            backgroundColor: data.map((_, i) => palette[i % palette.length]),
            borderRadius: 8, maxBarThickness: 40,
          }],
        }}
        options={{
          ...baseOpts(c),
          scales: {
            x: { grid: { display: false }, ticks: { color: c.muted, font: { size: 11 } }, border: { display: false } },
            y: { grid: { color: hexA(c.muted, 0.12) }, ticks: { color: c.muted, font: { size: 11 }, maxTicksLimit: 4, precision: 0 }, border: { display: false } },
          },
        }}
      />
    </div>
  );
}
