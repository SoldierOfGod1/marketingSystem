"use client";
import { useEffect, useState } from "react";
import {
  Chart as ChartJS, ArcElement, BarElement, CategoryScale, LinearScale, Tooltip, Legend,
} from "chart.js";
import { Doughnut, Bar } from "react-chartjs-2";
import type { Analytics } from "../lib/api";
import { cssVar } from "../lib/constants";
import { Empty } from "./primitives";

ChartJS.register(ArcElement, BarElement, CategoryScale, LinearScale, Tooltip, Legend);

/** Only render canvases on the client; re-read CSS vars when theme changes. */
function useThemeColors(themeVersion: number) {
  const [c, setC] = useState({
    green: "#00D98B", blue: "#4A9EFF", amber: "#FFB020", purple: "#9B5FFF",
    teal: "#00E5C8", grey: "#6B85A8", muted: "#7A9AB8", card: "#101E30", border: "#182C44",
  });
  useEffect(() => {
    setC({
      green: cssVar("--green"), blue: cssVar("--c2"), amber: cssVar("--amber"),
      purple: cssVar("--purple"), teal: cssVar("--teal"), grey: cssVar("--grey"),
      muted: cssVar("--muted"), card: cssVar("--card"), border: cssVar("--border"),
    });
  }, [themeVersion]);
  return c;
}

const STAGE_KEY: Record<string, "blue" | "purple" | "green" | "grey"> = {
  lead: "blue", prospect: "purple", customer: "green", churned: "grey",
};

export function FunnelDoughnut({ funnel, themeVersion }: { funnel: Analytics["funnel"]; themeVersion: number }) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const c = useThemeColors(themeVersion);
  const total = funnel.reduce((s, f) => s + f.count, 0);
  if (total === 0) return <Empty icon="👥" title="No contacts yet" message="Add leads to populate the funnel." />;
  if (!mounted) return <div style={{ height: 220 }} />;

  return (
    <div style={{ height: 240 }}>
      <Doughnut
        data={{
          labels: funnel.map((f) => f.stage),
          datasets: [{
            data: funnel.map((f) => f.count),
            backgroundColor: funnel.map((f) => c[STAGE_KEY[f.stage] ?? "blue"]),
            borderColor: c.card,
            borderWidth: 3,
          }],
        }}
        options={{
          responsive: true, maintainAspectRatio: false, cutout: "60%",
          plugins: {
            legend: { position: "right", labels: { color: c.muted, boxWidth: 10, font: { size: 11 }, padding: 12, usePointStyle: true } },
            tooltip: { backgroundColor: "#060D18", borderColor: c.border, borderWidth: 1, padding: 10 },
          },
        }}
      />
    </div>
  );
}

export function ChannelBar({ channels, themeVersion }: { channels: Analytics["channels"]; themeVersion: number }) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const c = useThemeColors(themeVersion);
  const withData = channels.filter((ch) => ch.metric > 0).slice(0, 6);
  if (withData.length === 0) return <Empty icon="📡" title="No channel data" message="Live integrations report reach here." />;
  if (!mounted) return <div style={{ height: 220 }} />;

  return (
    <div style={{ height: 240 }}>
      <Bar
        data={{
          labels: withData.map((ch) => ch.name),
          datasets: [{
            label: "Audience",
            data: withData.map((ch) => ch.metric),
            backgroundColor: c.blue,
            borderRadius: 4,
            maxBarThickness: 34,
          }],
        }}
        options={{
          responsive: true, maintainAspectRatio: false,
          plugins: {
            legend: { display: false },
            tooltip: { backgroundColor: "#060D18", borderColor: c.border, borderWidth: 1, padding: 10 },
          },
          scales: {
            x: { grid: { display: false }, ticks: { color: c.muted, font: { size: 11 } } },
            y: { grid: { color: "rgba(255,255,255,.05)" }, ticks: { color: c.muted, font: { size: 11 } } },
          },
        }}
      />
    </div>
  );
}
