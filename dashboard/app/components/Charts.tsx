"use client";
import { useEffect, useMemo, useState } from "react";
import {
  Chart as ChartJS, ArcElement, BarElement, LineElement, PointElement,
  BarController, LineController,
  CategoryScale, LinearScale, Filler, Tooltip, Legend,
  type ChartData, type ScriptableContext,
} from "chart.js";
import { Doughnut, Bar, Chart } from "react-chartjs-2";
import type { Analytics } from "../lib/api";
import { cssVar } from "../lib/constants";
import { Empty } from "./primitives";
import { IconChart, IconUsers, IconShare } from "./icons";

ChartJS.register(
  ArcElement, BarElement, LineElement, PointElement, BarController, LineController,
  CategoryScale, LinearScale, Filler, Tooltip, Legend,
);

// Charts move only to show a change: a short ease-out when data updates, nothing under reduced motion.
// Set fields individually: replacing the defaults object drops Chart.js's internal animation functions.
const reduceMotion = typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
if (ChartJS.defaults.animation) {
  ChartJS.defaults.animation.duration = reduceMotion ? 0 : 320;
  ChartJS.defaults.animation.easing = "easeOutCubic";
}

function useColors(themeVersion: number) {
  const [c, setC] = useState({
    p1: "#3b8bff", p2: "#2dd4bf", p3: "#a17cff", p4: "#ff7a90", p5: "#f5c451", p6: "#34d399",
    line: "#3b8bff", line2: "#8a94a8", muted: "#949db1", border: "#272d3a", panel: "#1c212c",
    text: "#eef1f6", text2: "#b4bccb", dark: true,
  });
  useEffect(() => {
    setC({
      p1: cssVar("--p1"), p2: cssVar("--p2"), p3: cssVar("--p3"), p4: cssVar("--p4"),
      p5: cssVar("--p5"), p6: cssVar("--p6"), line: cssVar("--p-line"), line2: cssVar("--p-line-2"),
      muted: cssVar("--muted"), border: cssVar("--border"), panel: cssVar("--panel"),
      text: cssVar("--text"), text2: cssVar("--text-2"),
      dark: document.documentElement.getAttribute("data-theme") !== "light",
    });
  }, [themeVersion]);
  return c;
}
type Colors = ReturnType<typeof useColors>;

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

/** Diagonal hatch fill — the quiet bars behind the one that matters. */
function hatch(color: string, bg: string): CanvasPattern | string {
  if (typeof document === "undefined") return color;
  const size = 8;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return color;
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, size, size);
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(-1, size + 1); ctx.lineTo(size + 1, -1);
  ctx.moveTo(-1, 1); ctx.lineTo(1, -1);
  ctx.moveTo(size - 1, size + 1); ctx.lineTo(size + 1, size - 1);
  ctx.stroke();
  return ctx.createPattern(canvas, "repeat") ?? color;
}

function tooltip(c: Colors) {
  return {
    backgroundColor: c.dark ? "#0b0e14" : "#111827",
    borderColor: c.dark ? "#333a4a" : "#111827",
    borderWidth: 1,
    titleColor: "#ffffff",
    bodyColor: "#c9d0dc",
    titleFont: { weight: 600 as const, size: 12 },
    bodyFont: { size: 12 },
    padding: 12,
    cornerRadius: 10,
    caretSize: 6,
    boxPadding: 5,
    usePointStyle: true,
    displayColors: true,
  };
}

const baseOpts = (c: Colors) => ({
  responsive: true,
  maintainAspectRatio: false,
  plugins: { legend: { display: false }, tooltip: tooltip(c) },
});

const axes = (c: Colors, precision?: number) => ({
  x: { grid: { display: false }, ticks: { color: c.muted, font: { size: 11 } }, border: { display: false } },
  y: {
    grid: { color: hexA(c.muted, 0.12) },
    border: { display: false, dash: [4, 4] },
    ticks: { color: c.muted, font: { size: 11 }, maxTicksLimit: 5, precision },
  },
});

const RANGES = [
  { value: 0, label: "All weeks" },
  { value: 8, label: "Last 8 weeks" },
  { value: 4, label: "Last 4 weeks" },
];

/**
 * Contacts over time: cumulative contacts as the line, weekly activity as
 * hatched bars underneath. The range pill only trims what is already loaded.
 */
export function TrendLine({ ts, themeVersion }: { ts?: Analytics["timeseries"]; themeVersion: number }) {
  const c = useColors(themeVersion);
  const mounted = useMounted();
  const [range, setRange] = useState(0);
  const all = ts ?? [];
  const series = range > 0 ? all.slice(-range) : all;
  const total = all.reduce((s, p) => s + p.contacts, 0);
  const activityFill = useMemo(() => (mounted ? hatch(hexA(c.line2, 0.75), hexA(c.line2, 0.12)) : c.line2), [mounted, c.line2]);

  if (!mounted) return <div style={{ height: 280 }} />;
  if (total === 0) {
    return (
      <Empty
        icon={<IconChart width={20} height={20} />}
        title="No history yet"
        message="The trend draws itself as contacts and activity come in."
      />
    );
  }

  const ranges = RANGES.filter((r) => r.value === 0 || r.value < all.length);

  const data: ChartData<"bar" | "line"> = {
    labels: series.map((p) => p.label),
    datasets: [
      {
        type: "line" as const,
        label: "Cumulative contacts",
        data: series.map((p) => p.cumulative),
        borderColor: c.line, borderWidth: 2.5, tension: 0.4,
        pointRadius: 0, pointHoverRadius: 5, pointHoverBorderWidth: 3,
        pointHoverBackgroundColor: c.line, pointHoverBorderColor: c.panel,
        fill: true,
        order: 1,
        backgroundColor: (ctx: ScriptableContext<"line">) => {
          const area = ctx.chart.chartArea;
          if (!area) return "transparent";
          const g = ctx.chart.ctx.createLinearGradient(0, area.top, 0, area.bottom);
          g.addColorStop(0, hexA(c.line, 0.26));
          g.addColorStop(1, hexA(c.line, 0));
          return g;
        },
      },
      {
        type: "bar" as const,
        label: "Weekly activity",
        data: series.map((p) => p.activity),
        backgroundColor: activityFill,
        hoverBackgroundColor: hexA(c.line2, 0.9),
        borderColor: c.line2,
        borderWidth: { top: 2, left: 0, right: 0, bottom: 0 },
        borderRadius: 6,
        borderSkipped: false,
        maxBarThickness: 26,
        order: 2,
        yAxisID: "y1",
      },
    ],
  };

  return (
    <div>
      {ranges.length > 1 && (
        <div className="row" style={{ justifyContent: "flex-end", marginTop: -8, marginBottom: 10 }}>
          <select
            className="chip"
            aria-label="Range"
            value={range}
            onChange={(e) => setRange(Number(e.target.value))}
          >
            {ranges.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
          </select>
        </div>
      )}
      <div style={{ height: 260 }}>
        <Chart
          type="bar"
          data={data}
          options={{
            ...baseOpts(c),
            interaction: { mode: "index", intersect: false },
            scales: {
              ...axes(c),
              // Weekly activity is a much smaller number than the running total;
              // its own axis keeps the bars readable.
              y1: {
                position: "right" as const,
                grid: { display: false },
                border: { display: false },
                ticks: { color: hexA(c.line2, 0.9), font: { size: 11 }, maxTicksLimit: 5, precision: 0 },
              },
            },
          }}
        />
      </div>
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
  if (total === 0) {
    return <Empty icon={<IconUsers width={20} height={20} />} title="No contacts yet" message="The funnel fills as leads arrive." />;
  }

  return (
    <div style={{ display: "grid", gridTemplateColumns: "minmax(120px,160px) minmax(0,1fr)", gap: 20, alignItems: "center" }}>
      <div style={{ height: 160, position: "relative" }}>
        <Doughnut
          data={{
            labels: data.map((f) => f.stage),
            datasets: [{
              data: data.map((f) => f.count),
              backgroundColor: data.map((f) => c[STAGE_TINT[f.stage] ?? "p1"]),
              borderColor: c.panel, borderWidth: 3, borderRadius: 6, hoverOffset: 6,
            }],
          }}
          options={{ ...baseOpts(c), cutout: "72%" }}
        />
        <div style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", pointerEvents: "none" }}>
          <div style={{ textAlign: "center" }}>
            <div className="tnum" style={{ fontSize: 22, fontWeight: 600, letterSpacing: "-0.03em", lineHeight: 1 }}>{total.toLocaleString()}</div>
            <div className="muted" style={{ fontSize: 11 }}>contacts</div>
          </div>
        </div>
      </div>
      <div className="grid" style={{ gap: 10 }}>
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
  const quiet = useMemo(() => (mounted ? hatch(hexA(c.line, 0.5), hexA(c.line, 0.08)) : c.line), [mounted, c.line]);
  if (!mounted) return <div style={{ height: 230 }} />;
  if (data.length === 0) {
    return <Empty icon={<IconShare width={20} height={20} />} title="No sources yet" message="Where contacts come from shows here once the first ones land." />;
  }
  const max = Math.max(...data.map((s) => s.count));

  return (
    <div style={{ height: 230 }}>
      <Bar
        data={{
          labels: data.map((s) => s.source),
          datasets: [{
            label: "Contacts",
            data: data.map((s) => s.count),
            // The leading source gets the solid blue-to-violet fill; the rest are hatched.
            backgroundColor: (ctx: ScriptableContext<"bar">) => {
              const v = data[ctx.dataIndex]?.count ?? 0;
              if (v !== max) return quiet;
              const area = ctx.chart.chartArea;
              if (!area) return c.line;
              const g = ctx.chart.ctx.createLinearGradient(0, area.top, 0, area.bottom);
              g.addColorStop(0, c.line);
              g.addColorStop(1, c.line2);
              return g;
            },
            borderColor: data.map((s) => (s.count === max ? "transparent" : hexA(c.line, 0.7))),
            borderWidth: { top: 2, left: 0, right: 0, bottom: 0 },
            borderSkipped: false,
            borderRadius: 8,
            maxBarThickness: 44,
          }],
        }}
        options={{ ...baseOpts(c), scales: axes(c, 0) }}
      />
    </div>
  );
}
