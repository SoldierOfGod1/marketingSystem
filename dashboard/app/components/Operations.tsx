import type { Task, EventRow } from "../lib/api";
import { Empty } from "./primitives";

const STATUS_COLOR: Record<string, string> = {
  queued: "var(--info)",
  running: "var(--accent)",
  succeeded: "var(--live)",
  failed: "var(--mock)",
  dead: "var(--danger)",
};

function timeAgo(iso: string): string {
  const s = Math.round((Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}

export function TaskList({ tasks }: { tasks: Task[] }) {
  if (!tasks.length) return <Empty label="No tasks queued. Trigger an action to see the orchestrator work." />;
  return (
    <div className="grid" style={{ gap: 8 }}>
      {tasks.slice(0, 8).map((t) => (
        <div key={t.id} className="between" style={{ padding: "9px 11px", borderRadius: 9, background: "var(--surface-2)", border: "1px solid var(--border)" }}>
          <div className="row" style={{ gap: 10, minWidth: 0 }}>
            <span className="dot" style={{ background: STATUS_COLOR[t.status] ?? "var(--text-3)" }} />
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 13, fontWeight: 600 }}>{t.type}</div>
              <div className="dim" style={{ fontSize: 11.5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: 220 }}>
                {t.lastError ? t.lastError : `attempt ${t.attempts}/${t.maxAttempts}`}
              </div>
            </div>
          </div>
          <span style={{ fontSize: 11.5, fontWeight: 650, color: STATUS_COLOR[t.status] ?? "var(--text-3)", textTransform: "capitalize" }}>
            {t.status}
          </span>
        </div>
      ))}
    </div>
  );
}

export function ActivityFeed({ events }: { events: EventRow[] }) {
  if (!events.length) return <Empty label="No activity yet." />;
  return (
    <div className="grid" style={{ gap: 0 }}>
      {events.slice(0, 12).map((e, i) => (
        <div key={e.id} className="row" style={{ gap: 11, padding: "9px 2px", borderBottom: i < 11 ? "1px solid var(--border)" : "none" }}>
          <span className="dot" style={{ background: "var(--accent)", opacity: 0.8 }} />
          <span style={{ fontSize: 13, flex: 1 }}>{e.type}</span>
          <span className="dim tnum" style={{ fontSize: 11.5 }}>{timeAgo(e.at)}</span>
        </div>
      ))}
    </div>
  );
}
