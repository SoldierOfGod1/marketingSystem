"use client";
/**
 * Kairo's console: give it a goal, watch the run happen, stop it.
 *
 * Kairo only reads and drafts. Anything it makes lands in the outbox as a
 * pending approval, so this panel never offers a publish button of its own.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, type KairoRun, type KairoStatus, type KairoStep } from "../../lib/api";
import { BUSINESS_BY_SLUG, type BusinessSlug } from "../../lib/businesses";
import { BizMark } from "../portfolio/bits";

const POLL_RUNNING_MS = 2000;
const POLL_IDLE_MS = 20000;

const TOOL_LABEL: Record<string, string> = {
  business_overview: "Read the business overview",
  list_approvals: "Checked the outbox",
  list_reviews: "Read customer reviews",
  list_drafts: "Read saved drafts",
  recent_activity: "Read recent activity",
  toni_status: "Checked Toni's week",
  ask_specialist: "Asked a specialist",
  submit_social_post: "Drafted a social post",
  draft_review_reply: "Drafted a review reply",
  save_draft: "Saved a draft",
};

const DRAFT_TOOLS = new Set(["submit_social_post", "draft_review_reply", "save_draft"]);

const SUGGESTIONS: readonly string[] = [
  "What needs my attention this week?",
  "Reply to any unanswered reviews",
  "Draft three posts for the weekend",
];

interface Props {
  /** null means every business: Kairo then shows runs but cannot start one. */
  scope: BusinessSlug | null;
  /** Called when a run finishes, so the outbox can pick up new drafts. */
  onRunFinished?: () => void;
}

export function KairoConsole({ scope, onRunFinished }: Props) {
  const [status, setStatus] = useState<KairoStatus | null>(null);
  const [runs, setRuns] = useState<readonly KairoRun[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<{ run: KairoRun; steps: readonly KairoStep[] } | null>(null);
  const [goal, setGoal] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const lastStatus = useRef<string | null>(null);

  useEffect(() => {
    api.kairo.status().then((r) => setStatus(r.kairo)).catch(() => setStatus(null));
  }, []);

  // ⌘K / Ctrl+K puts the cursor in the goal box from anywhere on the page.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const loadRuns = useCallback(async () => {
    try {
      const { runs: rows } = scope ? await api.kairo.runs(scope) : await api.kairo.runsAll();
      setRuns(rows);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not reach the server.");
    }
  }, [scope]);

  useEffect(() => {
    setSelected(null);
    setDetail(null);
    void loadRuns();
  }, [loadRuns]);

  const anyRunning = runs.some((r) => r.status === "running");
  useEffect(() => {
    const t = setInterval(() => void loadRuns(), anyRunning ? POLL_RUNNING_MS * 2 : POLL_IDLE_MS);
    return () => clearInterval(t);
  }, [loadRuns, anyRunning]);

  // Default to the newest run so the trace is never empty when there is history.
  const shownId = selected ?? runs[0]?.id ?? null;
  const shownRun = runs.find((r) => r.id === shownId) ?? null;

  useEffect(() => {
    if (!shownRun) { setDetail(null); return; }
    let stop = false;
    const fetchOnce = async () => {
      try {
        const d = await api.kairo.run(shownRun.businessSlug, shownRun.id);
        if (stop) return;
        setDetail(d);
        if (lastStatus.current === "running" && d.run.status !== "running") {
          void loadRuns();
          onRunFinished?.();
        }
        lastStatus.current = d.run.status;
      } catch {
        // Keep the last trace on screen; the run list shows the connection error.
      }
    };
    void fetchOnce();
    if (shownRun.status !== "running") return () => { stop = true; };
    const t = setInterval(() => void fetchOnce(), POLL_RUNNING_MS);
    return () => { stop = true; clearInterval(t); };
  }, [shownRun?.id, shownRun?.status, shownRun?.businessSlug, loadRuns, onRunFinished]); // eslint-disable-line react-hooks/exhaustive-deps

  const start = async (text: string) => {
    if (!scope || text.trim().length < 3 || busy) return;
    setBusy(true);
    setError(null);
    try {
      const { run } = await api.kairo.start(scope, text.trim());
      setGoal("");
      setRuns((prev) => [run, ...prev.filter((r) => r.id !== run.id)]);
      setSelected(run.id);
      lastStatus.current = "running";
    } catch (err) {
      setError(err instanceof Error ? err.message : "Kairo could not start.");
    } finally {
      setBusy(false);
    }
  };

  const cancel = async (run: KairoRun) => {
    try {
      await api.kairo.cancel(run.businessSlug, run.id);
      await loadRuns();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not stop the run.");
    }
  };

  const off = status !== null && !status.enabled;
  const scopedName = scope ? BUSINESS_BY_SLUG[scope].short : null;
  const running = runs.find((r) => r.status === "running" && (!scope || r.businessSlug === scope));

  return (
    <section className="kairo" aria-label="Kairo">
      <header className="kairo-head">
        <div className="kairo-id">
          <span className={`kairo-pulse ${running ? "is-live" : ""}`} aria-hidden />
          <div>
            <h2 className="kairo-name">Kairo</h2>
            <p className="kairo-sub">
              {status === null
                ? "Checking the orchestrator…"
                : off
                  ? "Off. Set ORCHESTRATOR=grok and XAI_API_KEY in .env, then restart the server."
                  : `Grok (${status.model}) · up to $${status.maxRunUsd.toFixed(2)} a run, $${status.maxDayUsd.toFixed(2)} a day`}
            </p>
          </div>
        </div>
        <span className="kairo-rule">Drafts only. Nothing publishes until you approve it.</span>
      </header>

      <form
        className="kairo-ask"
        onSubmit={(e) => { e.preventDefault(); void start(goal); }}
      >
        <label htmlFor="kairo-goal" className="sr-only">Goal for Kairo</label>
        <textarea
          id="kairo-goal"
          ref={inputRef}
          rows={2}
          value={goal}
          maxLength={1000}
          disabled={!scope || off}
          placeholder={
            !scope ? "Pick a business on the left to give Kairo a goal"
              : `Ask Kairo to work on ${scopedName}…`
          }
          onChange={(e) => setGoal(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void start(goal); }
          }}
        />
        <div className="kairo-ask-foot">
          <div className="kairo-chips">
            {scope && !off && SUGGESTIONS.map((s) => (
              <button key={s} type="button" className="kairo-chip" onClick={() => void start(s)} disabled={busy || Boolean(running)}>
                {s}
              </button>
            ))}
          </div>
          <span className="kairo-kbd" aria-hidden>Ctrl K</span>
          <button
            type="submit"
            className="btn btn-primary"
            disabled={!scope || off || busy || goal.trim().length < 3 || Boolean(running)}
          >
            {busy ? "Starting…" : running ? "Kairo is working" : "Start run"}
          </button>
        </div>
        {error && <p className="kairo-error" role="alert">{error}</p>}
      </form>

      <div className="kairo-body">
        <RunList runs={runs} shownId={shownId} onSelect={setSelected} showBusiness={!scope} />
        <Trace run={detail?.run.id === shownId ? detail.run : shownRun} steps={detail?.run.id === shownId ? detail.steps : []} onCancel={cancel} />
      </div>
    </section>
  );
}

function RunList({
  runs, shownId, onSelect, showBusiness,
}: {
  runs: readonly KairoRun[];
  shownId: string | null;
  onSelect: (id: string) => void;
  showBusiness: boolean;
}) {
  if (runs.length === 0) {
    return (
      <div className="kairo-runs kairo-empty">
        No runs yet. Give Kairo a goal, or wait for the daily brief.
      </div>
    );
  }
  return (
    <ol className="kairo-runs" aria-label="Runs">
      {runs.map((r) => {
        const b = BUSINESS_BY_SLUG[r.businessSlug as BusinessSlug];
        return (
          <li key={r.id}>
            <button
              type="button"
              className={`kairo-run ${r.id === shownId ? "is-on" : ""}`}
              aria-current={r.id === shownId}
              onClick={() => onSelect(r.id)}
            >
              <span className={`kairo-dot s-${r.status}`} aria-label={r.status} />
              <span className="kairo-run-goal">{r.goal}</span>
              <span className="kairo-run-meta">
                {showBusiness && b && <BizMark business={b} size={14} round />}
                {r.trigger === "schedule" ? "Daily brief" : "You"} · {ago(r.createdAt)}
              </span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

interface TraceRow {
  key: string;
  kind: "tool" | "text" | "error";
  name: string | null;
  input?: unknown;
  output?: unknown;
  pending: boolean;
  at: string;
}

/** A tool call and its answer are one line in the log, not two. */
function toRows(steps: readonly KairoStep[], live: boolean): TraceRow[] {
  const rows: TraceRow[] = [];
  const open = new Map<string, number[]>();
  for (const s of steps) {
    if (s.kind === "tool_call") {
      const i = rows.push({ key: `c${s.seq}`, kind: "tool", name: s.name, input: s.input, pending: true, at: s.at }) - 1;
      open.set(s.name ?? "", [...(open.get(s.name ?? "") ?? []), i]);
    } else if (s.kind === "tool_result") {
      const queue = open.get(s.name ?? "") ?? [];
      const i = queue.shift();
      if (i === undefined) rows.push({ key: `r${s.seq}`, kind: "tool", name: s.name, output: s.output, pending: false, at: s.at });
      else rows[i] = { ...rows[i]!, output: s.output, pending: false };
    } else {
      rows.push({ key: `t${s.seq}`, kind: s.kind === "error" ? "error" : "text", name: s.name, output: s.output ?? s.input, pending: false, at: s.at });
    }
  }
  return live ? rows : rows.map((r) => ({ ...r, pending: false }));
}

function Trace({
  run, steps, onCancel,
}: {
  run: KairoRun | null;
  steps: readonly KairoStep[];
  onCancel: (run: KairoRun) => void;
}) {
  const live = run?.status === "running";
  const rows = useMemo(() => toRows(steps, live), [steps, live]);
  if (!run) return <div className="kairo-trace kairo-empty">The trace of a run appears here as Kairo works.</div>;

  const drafted = run.approvalIds.length;
  const started = Date.parse(run.createdAt);
  return (
    <article className="kairo-trace" aria-live="polite" aria-busy={live}>
      <header className="kairo-trace-head">
        <p className="kairo-goal">{run.goal}</p>
        <div className="kairo-trace-meta">
          <span className={`kairo-state s-${run.status}`}>{STATE[run.status]}</span>
          <span className="tnum">{(run.inputTokens + run.outputTokens).toLocaleString()} tokens</span>
          <span className="tnum">${run.costUsd.toFixed(3)}</span>
          {live && <button type="button" className="btn kairo-stop" onClick={() => onCancel(run)}>Stop run</button>}
        </div>
      </header>

      <ol className="kairo-log">
        {rows.map((r) => <LogRow key={r.key} row={r} startedAt={started} />)}
        {live && (
          <li className="kairo-step is-thinking">
            <span className="kairo-node" aria-hidden />
            <span className="kairo-step-title">Thinking…</span>
          </li>
        )}
      </ol>

      {!live && (run.summary || run.error) && (
        <div className={`kairo-outcome ${run.error ? "is-bad" : ""}`}>
          {run.error ?? run.summary}
          {drafted > 0 && (
            <a href="#outbox" className="kairo-outbox-link">
              {drafted} {drafted === 1 ? "draft" : "drafts"} waiting in the outbox
            </a>
          )}
        </div>
      )}
    </article>
  );
}

const STATE: Record<KairoRun["status"], string> = {
  running: "Working",
  succeeded: "Done",
  failed: "Failed",
  cancelled: "Stopped",
};

function LogRow({ row, startedAt }: { row: TraceRow; startedAt: number }) {
  const t = Math.max(0, Math.round((Date.parse(row.at) - startedAt) / 1000));
  const draft = row.name !== null && DRAFT_TOOLS.has(row.name);
  const title = row.kind === "tool"
    ? TOOL_LABEL[row.name ?? ""] ?? row.name ?? "Used a tool"
    : row.kind === "error" ? "Hit a problem" : "Kairo";
  const hasDetail = row.input !== undefined || row.output !== undefined;

  return (
    <li className={`kairo-step k-${row.kind} ${draft ? "is-draft" : ""} ${row.pending ? "is-pending" : ""}`}>
      <span className="kairo-node" aria-hidden />
      <span className="kairo-t tnum" aria-label={`${t} seconds in`}>{t}s</span>
      <div className="kairo-step-main">
        <span className="kairo-step-title">
          {title}
          {row.kind === "tool" && row.name && <code className="kairo-tool">{row.name}</code>}
        </span>
        {row.kind !== "tool" && typeof row.output === "string" && <p className="kairo-said">{row.output}</p>}
        {row.kind === "tool" && hasDetail && (
          <details className="kairo-io">
            <summary>{row.pending ? "Waiting for the answer" : "What went in and out"}</summary>
            {row.input !== undefined && <pre>{pretty(row.input)}</pre>}
            {row.output !== undefined && <pre>{pretty(row.output)}</pre>}
          </details>
        )}
      </div>
    </li>
  );
}

function pretty(v: unknown): string {
  const s = typeof v === "string" ? v : JSON.stringify(v, null, 2);
  return s.length > 4000 ? `${s.slice(0, 4000)}\n…` : s;
}

function ago(iso: string): string {
  const s = Math.round((Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}
