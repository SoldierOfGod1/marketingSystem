"use client";
/**
 * How much of each video children watch, from the weekly report Toni plans
 * with. Watched % leads because it is what decides whether YouTube shows a
 * video to more people; views follow.
 *
 * Read from the saved report, so opening the dashboard costs no YouTube
 * quota; "Refresh" reads YouTube on purpose.
 */
import { useCallback, useEffect, useState } from "react";
import { Panel, Skeleton, timeAgo } from "../primitives";
import { api, type PerformanceReport, type ResultGroup } from "../../lib/api";

const SHOWN = 8;
const LANGUAGE: Record<string, string> = { en: "EN", af: "AF", st: "ST", zu: "ZU" };

function Groups({ label, groups }: { label: string; groups: ResultGroup[] }) {
  if (!groups.length) return null;
  return (
    <div style={{ flex: 1, minWidth: 0 }}>
      <div className="muted" style={{ fontSize: 11.5, marginBottom: 6 }}>{label}</div>
      {groups.map((g) => (
        <div key={g.name} className="between" style={{ fontSize: 12.5, padding: "3px 0" }}>
          <span style={{ textTransform: "capitalize" }}>{g.name}</span>
          <span className="tnum">{g.averageViewPercentage}% <span className="muted">· {g.videos}</span></span>
        </div>
      ))}
    </div>
  );
}

export function VideoScoreboard() {
  const [report, setReport] = useState<PerformanceReport | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.toni.performance()
      .then((r) => setReport(r.report))
      .catch((err: unknown) => setError(err instanceof Error ? err.message : "the report could not be read"));
  }, []);

  const refresh = useCallback(async () => {
    setBusy(true);
    try {
      setReport((await api.toni.refreshPerformance()).report);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "YouTube did not answer");
    } finally {
      setBusy(false);
    }
  }, []);

  const right = (
    <button className="btn" onClick={() => void refresh()} disabled={busy} style={{ fontSize: 12 }}>
      {busy ? "Reading YouTube…" : "Refresh"}
    </button>
  );

  if (report === undefined && !error) return <Panel title="What children watch"><Skeleton h={140} /></Panel>;

  return (
    <Panel title="What children watch" right={right}>
      {error && <div className="badge b-red" style={{ display: "block", whiteSpace: "normal", marginBottom: 12 }}>{error}</div>}
      {!report ? (
        <div className="muted" style={{ fontSize: 13 }}>No report yet. The Saturday run makes one, or press Refresh.</div>
      ) : (
        <>
          <div className="muted" style={{ fontSize: 11.5, marginBottom: 14 }}>
            {report.judged < 6
              ? `Too early to judge: ${report.judged} video${report.judged === 1 ? "" : "s"} are 3+ days old with 20+ views. Toni starts using this at 6.`
              : `${report.judged} videos judged; Toni plans with this.`} Updated {timeAgo(report.at)}.
          </div>
          <div className="row" style={{ gap: 18, marginBottom: 14 }}>
            <Groups label="Watched, by kind" groups={report.byKind} />
            <Groups label="Watched, by language" groups={report.byLanguage} />
          </div>
          <div className="grid" style={{ gap: 0 }}>
            {report.videos.slice(0, SHOWN).map((v) => (
              <a
                key={v.videoId}
                href={v.kind === "long" ? `https://www.youtube.com/watch?v=${v.videoId}` : `https://www.youtube.com/shorts/${v.videoId}`}
                target="_blank"
                rel="noreferrer"
                className="between"
                style={{ padding: "8px 0", borderBottom: "1px solid var(--border)", fontSize: 12.5, gap: 10, color: "inherit", textDecoration: "none" }}
              >
                <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  <span className="muted">{LANGUAGE[v.language] ?? v.language} · </span>{v.title}
                </span>
                <span className="tnum" style={{ flexShrink: 0 }}>
                  {v.averageViewPercentage}% <span className="muted">· {v.views.toLocaleString()} views</span>
                </span>
              </a>
            ))}
          </div>
        </>
      )}
    </Panel>
  );
}
