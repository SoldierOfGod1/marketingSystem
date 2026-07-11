"use client";
import { useCallback, useEffect, useState } from "react";
import {
  api, type SystemStatus, type Analytics, type Task, type EventRow, type OwnerReport,
} from "./lib/api";
import { Section } from "./components/primitives";
import { StackDiagram } from "./components/StackDiagram";
import { KpiRow, Funnel, ChannelStrip } from "./components/Metrics";
import { TaskList, ActivityFeed } from "./components/Operations";
import { OwnerReportCard } from "./components/OwnerReport";
import { ActionComposer } from "./components/ActionComposer";
import {
  IconChart, IconInbox, IconDoc, IconBolt, IconRefresh, IconOrbit,
} from "./components/icons";

export default function Page() {
  const [status, setStatus] = useState<SystemStatus | null>(null);
  const [analytics, setAnalytics] = useState<Analytics | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [events, setEvents] = useState<EventRow[]>([]);
  const [report, setReport] = useState<OwnerReport | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      const [s, a, t, e] = await Promise.all([api.status(), api.analytics(), api.tasks(), api.events()]);
      setStatus(s); setAnalytics(a); setTasks(t.tasks); setEvents(e.events); setErr(null);
    } catch {
      setErr("Can't reach the API. Is the server running on :4000?");
    }
  }, []);

  const loadReport = useCallback(async () => {
    try { setReport(await api.report()); } catch { /* leave prior */ }
  }, []);

  useEffect(() => {
    load(); loadReport();
    const id = setInterval(load, 5000);
    return () => clearInterval(id);
  }, [load, loadReport]);

  const refresh = async () => {
    setRefreshing(true);
    await Promise.all([load(), loadReport()]);
    setRefreshing(false);
  };

  return (
    <div className="shell">
      <Header status={status} onRefresh={refresh} refreshing={refreshing} />

      {err && (
        <div className="card card-pad" style={{ marginBottom: 16, borderColor: "var(--danger)", color: "var(--danger)" }}>
          {err}
        </div>
      )}

      {/* KPIs */}
      <div style={{ marginBottom: 16 }}>
        {analytics && <KpiRow kpis={analytics.kpis} />}
      </div>

      {/* The live tech-stack diagram */}
      <div style={{ marginBottom: 20 }}>
        {status ? <StackDiagram status={status} /> : <Skeleton h={260} />}
      </div>

      {/* Two-column working area */}
      <div className="grid" style={{ gridTemplateColumns: "minmax(0,1.55fr) minmax(0,1fr)", gap: 16, alignItems: "start" }}>
        <div className="grid" style={{ gap: 16 }}>
          <Section title="Owner Summary Report" subtitle="Auto-written by Claude from live data" icon={<IconDoc />}>
            <OwnerReportCard report={report} />
          </Section>

          <Section title="Contact Funnel" subtitle="CRM Database" icon={<IconChart />}>
            {analytics ? <Funnel funnel={analytics.funnel} /> : <Skeleton h={140} />}
          </Section>

          <Section title="Channel Reach" subtitle="Followers & audience across integrations" icon={<IconOrbit />}>
            {analytics ? <ChannelStrip channels={analytics.channels} /> : <Skeleton h={80} />}
          </Section>
        </div>

        <div className="grid" style={{ gap: 16 }}>
          <Section title="Run an Action" subtitle="Enqueue orchestrator work" icon={<IconBolt />}>
            <ActionComposer onDone={refresh} />
          </Section>

          <Section title="Task Queue" subtitle={queueSummary(analytics)} icon={<IconBolt />}>
            <TaskList tasks={tasks} />
          </Section>

          <Section title="Activity" subtitle="Live event stream" icon={<IconInbox />}>
            <ActivityFeed events={events} />
          </Section>
        </div>
      </div>

      <Footer status={status} />
    </div>
  );
}

function Header({ status, onRefresh, refreshing }: { status: SystemStatus | null; onRefresh: () => void; refreshing: boolean; }) {
  return (
    <header className="between" style={{ marginBottom: 22, flexWrap: "wrap", gap: 14 }}>
      <div className="row" style={{ gap: 13 }}>
        <span aria-hidden style={{ display: "grid", placeItems: "center", width: 42, height: 42, borderRadius: 12, background: "var(--accent-soft)", color: "var(--accent)" }}>
          <IconOrbit width={24} height={24} />
        </span>
        <div>
          <h1 style={{ fontSize: 20 }}>Claude AI Marketing System</h1>
          <div className="dim" style={{ fontSize: 12.5 }}>
            Always-on orchestration · a team of Claude AI
          </div>
        </div>
      </div>
      <div className="row" style={{ gap: 12 }}>
        {status && (
          <span className="pill pill-live" title="Integrations running live vs mock">
            <span className="dot dot-live" />
            {status.liveCount}/{status.totalCount} live
          </span>
        )}
        <button className="btn" onClick={onRefresh} disabled={refreshing} aria-label="Refresh">
          <IconRefresh className={refreshing ? "spin" : ""} /> Refresh
        </button>
      </div>
    </header>
  );
}

function Footer({ status }: { status: SystemStatus | null }) {
  if (!status) return null;
  return (
    <footer className="row" style={{ gap: 16, flexWrap: "wrap", marginTop: 28, paddingTop: 16, borderTop: "1px solid var(--border)", fontSize: 12 }}>
      <span className="dim">Queue: {status.core.queue.backend}</span>
      <span className="dim">DB: {status.core.database.backend}</span>
      <span className="dim">Model: {status.core.claude.model}</span>
      <span className="dim">Memory: {status.core.memory.records} records</span>
      <span className="dim" style={{ marginLeft: "auto" }}>env: {status.env}</span>
    </footer>
  );
}

function queueSummary(a: Analytics | null): string {
  if (!a) return "—";
  const s = a.taskStats;
  return `${s.succeeded ?? 0} done · ${s.queued ?? 0} queued · ${s.dead ?? 0} dead`;
}

function Skeleton({ h }: { h: number }) {
  return <div className="card pulse" style={{ height: h, background: "var(--surface-2)" }} />;
}
