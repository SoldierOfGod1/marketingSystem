import type { Analytics } from "../lib/api";
import { Empty } from "./primitives";
import { IconShare } from "./icons";

const TINTS = ["--p1", "--p3", "--p2", "--p4", "--p5", "--p6"];

/**
 * Reach per social channel.
 *
 * A channel whose adapter is not live has no measurement, so it draws no bar —
 * a full-width bar for a mock follower count is a picture of something that
 * never happened. It shows "not connected" instead.
 */
export function ChannelList({ channels }: { channels: Analytics["channels"] }) {
  const rows = channels.filter((c) => c.layer === "social");
  if (rows.length === 0) return <Empty icon={<IconShare width={20} height={20} />} title="No channels" message="Social channels appear here once they are set up." />;

  const measured = rows.filter((r): r is typeof r & { metric: number } => r.metric !== null);
  const max = Math.max(1, ...measured.map((r) => r.metric));

  return (
    <div className="grid" style={{ gap: 14 }}>
      {rows.map((ch, i) => (
        <div key={ch.key} className="between" style={{ gap: 14 }}>
          <span style={{ fontSize: 13, minWidth: 78 }}>{ch.name}</span>
          <div style={{ flex: 1, height: 8, borderRadius: 999, background: "var(--panel-2)", overflow: "hidden" }}>
            {ch.metric !== null && (
              <div
                style={{
                  width: `${Math.max(6, (ch.metric / max) * 100)}%`, height: "100%", borderRadius: 999,
                  background: `var(${TINTS[i % TINTS.length]})`, transition: "width .5s ease",
                }}
              />
            )}
          </div>
          <span className="tnum muted" style={{ fontSize: 12.5, minWidth: 90, textAlign: "right" }}>
            {ch.metric !== null ? ch.metric.toLocaleString() : "not connected"}
          </span>
        </div>
      ))}
    </div>
  );
}
