import type { OwnerReport } from "../lib/api";
import { Badge, Skeleton } from "./primitives";
import { IconArrow } from "./icons";

export function OwnerReportCard({ report }: { report: OwnerReport | null }) {
  if (!report) {
    return <div className="grid" style={{ gap: 10 }}><Skeleton h={22} w="60%" /><Skeleton h={70} /><Skeleton h={44} /></div>;
  }
  return (
    <div className="grid" style={{ gap: 14 }}>
      <div className="between">
        <div style={{ fontSize: 16, fontWeight: 700 }}>{report.headline}</div>
        <Badge label={report.mode} cls={report.mode === "live" ? "b-green" : "b-amber"} />
      </div>
      <p className="muted" style={{ margin: 0, fontSize: 13.5, lineHeight: 1.65, whiteSpace: "pre-wrap" }}>
        {report.narrative}
      </p>
      <div className="row" style={{ gap: 11, padding: "13px 15px", borderRadius: 11, background: "rgba(var(--accent-rgb), .1)", border: "1px solid rgba(var(--accent-rgb), .28)" }}>
        <IconArrow style={{ color: "var(--c2)", flex: "none" }} />
        <div>
          <div className="mono" style={{ fontSize: 11, fontWeight: 700, color: "var(--c2)", textTransform: "uppercase", letterSpacing: ".08em" }}>
            Recommended action
          </div>
          <div style={{ fontSize: 13.5 }}>{report.recommendedAction}</div>
        </div>
      </div>
    </div>
  );
}
