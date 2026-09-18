import type { Task, EventRow } from "../lib/api";
import { TASK_BADGE } from "../lib/constants";
import { Badge, Empty } from "./primitives";
import { IconBolt } from "./icons";

function timeAgo(iso: string): string {
  const s = Math.round((Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}

export function TaskList({ tasks }: { tasks: Task[] }) {
  if (!tasks.length) return <Empty icon={<IconBolt width={20} height={20} />} title="No tasks yet" message="Run an action to see the orchestrator work." />;
  return (
    <div className="grid" style={{ gap: 8 }}>
      {tasks.slice(0, 8).map((t) => (
        <div key={t.id} className="between" style={{ padding: "11px 13px", borderRadius: 12, background: "var(--panel-2)", border: "1px solid var(--border)" }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 13, fontWeight: 600 }}>{t.type}</div>
            <div className="muted" style={{ fontSize: 11.5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: 200 }}>
              {t.lastError ? t.lastError : `attempt ${t.attempts}/${t.maxAttempts}`}
            </div>
          </div>
          <Badge label={t.status} cls={TASK_BADGE[t.status] ?? "b-grey"} />
        </div>
      ))}
    </div>
  );
}

export function ActivityFeed({ events }: { events: EventRow[] }) {
  if (!events.length) return <Empty icon={<IconBolt width={20} height={20} />} title="No activity yet" message="Events stream in as work runs." />;
  return (
    <div>
      {events.slice(0, 12).map((e, i) => (
        <div key={e.id} className="row" style={{ gap: 11, padding: "9px 2px", borderBottom: i < 11 ? "1px solid var(--border)" : "none" }}>
          <span className="dot" style={{ background: "var(--c2)" }} />
          <span style={{ fontSize: 13, flex: 1 }}>{e.type}</span>
          <span className="muted mono" style={{ fontSize: 11.5 }}>{timeAgo(e.at)}</span>
        </div>
      ))}
    </div>
  );
}
