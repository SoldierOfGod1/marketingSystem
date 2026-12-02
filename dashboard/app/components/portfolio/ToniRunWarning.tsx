"use client";
/**
 * A red banner when Toni's weekly run did not fill the week.
 *
 * Shows nothing when the last run was fine and recent. It exists because two
 * weeks went by in November 2026 with nothing posted: the failures were in a
 * log file, and a quiet dashboard looked the same as a healthy one.
 */
import { useEffect, useState } from "react";
import { api, type ToniRunStatus } from "../../lib/api";

/** The task runs every Saturday and Sunday; a run older than this means it has stopped (PC off, task disabled). */
const STALE_MS = 8 * 86_400_000;
const SHOWN_PROBLEMS = 3;

function headline(status: ToniRunStatus, stale: boolean): string {
  if (status.reconnect) return "YouTube needs reconnecting — nothing can upload until you do.";
  if (stale) return `Toni has not run since ${new Date(status.at).toLocaleDateString("en-ZA")} — is the PC on and the "Toni Weekly Videos" task enabled?`;
  return `Toni's last run planned ${status.planned} of ${status.of} videos${status.week ? ` for the week of ${status.week}` : ""}.`;
}

export function ToniRunWarning() {
  const [status, setStatus] = useState<ToniRunStatus | null>(null);

  useEffect(() => {
    api.toni.runStatus().then((r) => setStatus(r.status)).catch(() => setStatus(null));
  }, []);

  if (!status) return null;
  const stale = Date.now() - Date.parse(status.at) > STALE_MS;
  if (status.ok && !stale) return null;

  return (
    <div role="alert" className="badge b-red" style={{ display: "block", whiteSpace: "normal", padding: "12px 14px", borderRadius: 10, lineHeight: 1.45 }}>
      <div style={{ fontWeight: 650, marginBottom: 4 }}>{headline(status, stale)}</div>
      {status.reconnect && <div style={{ fontSize: 12.5 }}>Use Connect YouTube below, then run the week again.</div>}
      {status.problems.slice(0, SHOWN_PROBLEMS).map((p) => (
        <div key={p} style={{ fontSize: 12, opacity: 0.9 }}>· {p}</div>
      ))}
    </div>
  );
}
