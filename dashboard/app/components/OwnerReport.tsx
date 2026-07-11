import type { OwnerReport } from "../lib/api";
import { ModePill } from "./primitives";
import { IconArrow } from "./icons";

export function OwnerReportCard({ report }: { report: OwnerReport | null }) {
  if (!report) {
    return <div className="dim" style={{ padding: 20 }}>Generating owner summary…</div>;
  }
  return (
    <div className="grid" style={{ gap: 14 }}>
      <div className="between">
        <div style={{ fontSize: 16, fontWeight: 650 }}>{report.headline}</div>
        <ModePill mode={report.mode} />
      </div>
      <p
        className="muted"
        style={{ margin: 0, fontSize: 14, lineHeight: 1.65, whiteSpace: "pre-wrap" }}
      >
        {report.narrative}
      </p>
      <div
        className="row"
        style={{
          gap: 11, padding: "13px 15px", borderRadius: 11,
          background: "var(--accent-soft)", border: "1px solid rgba(224,120,92,.28)",
        }}
      >
        <IconArrow style={{ color: "var(--accent)", flex: "none" }} />
        <div>
          <div style={{ fontSize: 12, fontWeight: 700, color: "var(--accent)", textTransform: "uppercase", letterSpacing: ".04em" }}>
            Recommended action
          </div>
          <div style={{ fontSize: 14 }}>{report.recommendedAction}</div>
        </div>
      </div>
    </div>
  );
}
