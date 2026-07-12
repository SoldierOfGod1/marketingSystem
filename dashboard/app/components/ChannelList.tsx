import type { Analytics } from "../lib/api";
import { Empty } from "./primitives";

const TINTS = ["--p1", "--p3", "--p2", "--p4", "--p5", "--p6"];

export function ChannelList({ channels }: { channels: Analytics["channels"] }) {
  const rows = channels.filter((c) => c.layer === "social");
  const max = Math.max(1, ...rows.map((r) => r.metric));
  if (rows.length === 0) return <Empty icon="📡" title="No channels" />;
  return (
    <div className="grid" style={{ gap: 14 }}>
      {rows.map((ch, i) => {
        const pct = Math.max(6, (ch.metric / max) * 100);
        return (
          <div key={ch.key} className="between" style={{ gap: 14 }}>
            <span style={{ fontSize: 13, minWidth: 78 }}>{ch.name}</span>
            <div style={{ flex: 1, height: 5, borderRadius: 999, background: "var(--tint-grey)", overflow: "hidden" }}>
              <div style={{ width: `${pct}%`, height: "100%", borderRadius: 999, background: `var(${TINTS[i % TINTS.length]})`, transition: "width .5s ease" }} />
            </div>
            <span className="tnum muted" style={{ fontSize: 12.5, minWidth: 52, textAlign: "right" }}>
              {ch.metric > 0 ? ch.metric.toLocaleString() : "—"}
            </span>
          </div>
        );
      })}
    </div>
  );
}
