"use client";
import { useCallback, useEffect, useState } from "react";
import {
  api, type SystemStatus, type Analytics, type Task, type EventRow,
  type OwnerReport, type Contact, type Review,
} from "./lib/api";
import { Shell } from "./components/Shell";
import { Card, SectionLabel, SkeletonCard, Badge, Skeleton } from "./components/primitives";
import { KpiRow } from "./components/KpiRow";
import { StackPanel } from "./components/StackPanel";
import { FunnelDoughnut, ChannelBar } from "./components/Charts";
import { ContactsTable } from "./components/ContactsTable";
import { TaskList, ActivityFeed } from "./components/Operations";
import { OwnerReportCard } from "./components/OwnerReport";
import { ActionComposer } from "./components/ActionComposer";
import { IconStar } from "./components/icons";

export default function Page() {
  const [status, setStatus] = useState<SystemStatus | null>(null);
  const [analytics, setAnalytics] = useState<Analytics | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [events, setEvents] = useState<EventRow[]>([]);
  const [report, setReport] = useState<OwnerReport | null>(null);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [reviews, setReviews] = useState<Review[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [themeVersion, setThemeVersion] = useState(0);

  const load = useCallback(async () => {
    try {
      const [s, a, t, e, c, r] = await Promise.all([
        api.status(), api.analytics(), api.tasks(), api.events(), api.contacts(), api.reviews(),
      ]);
      setStatus(s); setAnalytics(a); setTasks(t.tasks); setEvents(e.events);
      setContacts(c.contacts); setReviews(r.reviews); setErr(null);
    } catch {
      setErr("Can't reach the API. Is the server running on :4000?");
    }
  }, []);

  const loadReport = useCallback(async () => {
    try { setReport(await api.report()); } catch { /* keep prior */ }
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
    <Shell
      live={status?.liveCount ?? 0}
      total={status?.totalCount ?? 0}
      onRefresh={refresh}
      refreshing={refreshing}
      onThemeChange={() => setThemeVersion((v) => v + 1)}
    >
      {err && (
        <div className="card" style={{ padding: 16, marginBottom: 18, borderColor: "var(--red)", color: "var(--red)" }}>{err}</div>
      )}

      {/* OVERVIEW */}
      <section id="overview" style={{ scrollMarginTop: 80 }}>
        <SectionLabel>Overview</SectionLabel>
        {analytics ? <KpiRow kpis={analytics.kpis} /> : (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(165px,1fr))", gap: 14 }}>
            {Array.from({ length: 6 }).map((_, i) => <SkeletonCard key={i} h={70} />)}
          </div>
        )}
      </section>

      {/* CHARTS */}
      <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", gap: 16, marginTop: 24 }}>
        <Card title="Contact Funnel">
          {analytics ? <FunnelDoughnut funnel={analytics.funnel} themeVersion={themeVersion} /> : <Skeleton h={220} />}
        </Card>
        <Card title="Channel Reach">
          {analytics ? <ChannelBar channels={analytics.channels} themeVersion={themeVersion} /> : <Skeleton h={220} />}
        </Card>
      </div>

      {/* TECH STACK */}
      <section id="stack" style={{ scrollMarginTop: 80, marginTop: 28 }}>
        <SectionLabel>Tech Stack · Live</SectionLabel>
        {status ? <StackPanel status={status} /> : <SkeletonCard h={240} />}
      </section>

      {/* WORKING AREA */}
      <div className="grid" style={{ gridTemplateColumns: "minmax(0,1.5fr) minmax(0,1fr)", gap: 16, alignItems: "start", marginTop: 28 }}>
        <div className="grid" style={{ gap: 16 }}>
          <section id="reports" style={{ scrollMarginTop: 80 }}>
            <Card title="Owner Summary Report"><OwnerReportCard report={report} /></Card>
          </section>

          <section id="crm" style={{ scrollMarginTop: 80 }}>
            <Card title="CRM Contacts" right={<span className="muted mono" style={{ fontSize: 12 }}>{contacts.length} total</span>}>
              <ContactsTable contacts={contacts} />
            </Card>
          </section>

          <section id="reviews" style={{ scrollMarginTop: 80 }}>
            <Card title="Reviews"><ReviewsList reviews={reviews} /></Card>
          </section>
        </div>

        <div className="grid" style={{ gap: 16 }}>
          <Card title="Run an Action"><ActionComposer onDone={refresh} /></Card>
          <Card title="Task Queue" right={<span className="muted mono" style={{ fontSize: 12 }}>{queueSummary(analytics)}</span>}>
            <TaskList tasks={tasks} />
          </Card>
          <section id="activity" style={{ scrollMarginTop: 80 }}>
            <Card title="Activity"><ActivityFeed events={events} /></Card>
          </section>
        </div>
      </div>

      <Footer status={status} />
    </Shell>
  );
}

function ReviewsList({ reviews }: { reviews: Review[] }) {
  if (!reviews.length) return <div className="muted" style={{ padding: 20, textAlign: "center", fontSize: 13 }}>No reviews synced yet.</div>;
  return (
    <div className="grid" style={{ gap: 10 }}>
      {reviews.slice(0, 5).map((r) => (
        <div key={r.id} style={{ padding: "11px 13px", borderRadius: 10, background: "var(--surface)", border: "1px solid var(--border)" }}>
          <div className="between" style={{ marginBottom: 5 }}>
            <span style={{ fontWeight: 600, fontSize: 13 }}>{r.author}</span>
            <span className="row" style={{ gap: 3, color: "var(--amber)" }} aria-label={`${r.rating} out of 5`}>
              {Array.from({ length: 5 }).map((_, i) => (
                <IconStar key={i} width={13} height={13} style={{ opacity: i < r.rating ? 1 : 0.25 }} />
              ))}
            </span>
          </div>
          <div className="muted" style={{ fontSize: 12.5 }}>{r.text}</div>
          <div style={{ marginTop: 6 }}>
            <Badge label={r.respondedAt ? "replied" : "needs reply"} cls={r.respondedAt ? "b-green" : "b-orange"} />
          </div>
        </div>
      ))}
    </div>
  );
}

function Footer({ status }: { status: SystemStatus | null }) {
  if (!status) return null;
  return (
    <footer className="row" style={{ gap: 18, flexWrap: "wrap", marginTop: 30, paddingTop: 16, borderTop: "1px solid var(--border)", fontSize: 12 }}>
      <span className="muted mono">queue: {status.core.queue.backend}</span>
      <span className="muted mono">db: {status.core.database.backend}</span>
      <span className="muted mono">model: {status.core.claude.model}</span>
      <span className="muted mono">memory: {status.core.memory.records}</span>
      <span className="muted mono" style={{ marginLeft: "auto" }}>env: {status.env}</span>
    </footer>
  );
}

function queueSummary(a: Analytics | null): string {
  if (!a) return "—";
  const s = a.taskStats;
  return `${s.succeeded ?? 0} done · ${s.queued ?? 0} queued`;
}
