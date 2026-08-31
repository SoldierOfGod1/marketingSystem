"use client";
import { useCallback, useEffect, useState } from "react";
import {
  api, type SystemStatus, type Analytics, type Task, type EventRow,
  type OwnerReport, type Contact, type Review, type Campaign,
} from "./lib/api";
import { Shell } from "./components/Shell";
import { Panel, Skeleton, SectionLabel } from "./components/primitives";
import { KpiRow } from "./components/KpiRow";
import { TrendLine, FunnelDonut, SourceBar } from "./components/Charts";
import { ChannelList } from "./components/ChannelList";
import { StackPanel } from "./components/StackPanel";
import { ContactsTable } from "./components/ContactsTable";
import { TaskList } from "./components/Operations";
import { OwnerReportCard } from "./components/OwnerReport";
import { ActionComposer } from "./components/ActionComposer";
import { RightRail } from "./components/RightRail";
import { SocialSection, SeoSection, AdsSection } from "./components/LayerSection";
import { IconChevron } from "./components/icons";

export default function Page() {
  const [status, setStatus] = useState<SystemStatus | null>(null);
  const [analytics, setAnalytics] = useState<Analytics | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [events, setEvents] = useState<EventRow[]>([]);
  const [report, setReport] = useState<OwnerReport | null>(null);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [reviews, setReviews] = useState<Review[]>([]);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [themeVersion, setThemeVersion] = useState(0);

  const load = useCallback(async () => {
    try {
      const [s, a, t, e, c, r, cam] = await Promise.all([
        api.status(), api.analytics(), api.tasks(), api.events(), api.contacts(), api.reviews(),
        api.campaigns(),
      ]);
      setStatus(s); setAnalytics(a); setTasks(t.tasks); setEvents(e.events);
      setContacts(c.contacts); setReviews(r.reviews); setCampaigns(cam.campaigns); setErr(null);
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

  const legend = (
    <div className="row" style={{ gap: 16, fontSize: 12 }}>
      <span className="row" style={{ gap: 6 }}><span className="dot" style={{ background: "var(--p-line)" }} />Cumulative</span>
      <span className="row" style={{ gap: 6 }}><span className="dot" style={{ background: "var(--p-line-2)" }} />Activity</span>
    </div>
  );

  return (
    <Shell
      live={status?.liveCount ?? 0}
      total={status?.totalCount ?? 0}
      onRefresh={refresh}
      refreshing={refreshing}
      onThemeChange={() => setThemeVersion((v) => v + 1)}
      rail={<RightRail events={events} contacts={contacts} />}
    >
      {err && <div className="panel" style={{ padding: 16, marginBottom: 18, borderColor: "var(--neg)", color: "var(--neg)" }}>{err}</div>}

      {/* Overview */}
      <section id="overview" style={{ scrollMarginTop: 76 }}>
        <div className="between" style={{ marginBottom: 16 }}>
          <h2 style={{ fontSize: 15, fontWeight: 600 }}>Overview</h2>
          <span className="chip">Today <IconChevron width={13} height={13} style={{ transform: "rotate(90deg)" }} /></span>
        </div>
        {analytics ? <KpiRow kpis={analytics.kpis} /> : (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(190px,1fr))", gap: 18 }}>
            {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} h={92} />)}
          </div>
        )}
      </section>

      {/* Trend + channels */}
      <div className="grid" style={{ gridTemplateColumns: "minmax(0,1.9fr) minmax(0,1fr)", gap: 18, marginTop: 22 }}>
        <Panel title="Contacts & Activity" right={legend}>
          {analytics ? <TrendLine ts={analytics.timeseries} themeVersion={themeVersion} /> : <Skeleton h={260} />}
        </Panel>
        <Panel title="Channel Reach">
          {analytics ? <ChannelList channels={analytics.channels} /> : <Skeleton h={200} />}
        </Panel>
      </div>

      {/* Source + funnel */}
      <div className="grid" style={{ gridTemplateColumns: "minmax(0,1fr) minmax(0,1fr)", gap: 18, marginTop: 18 }}>
        <Panel title="Contacts by Source">
          {analytics ? <SourceBar bySource={analytics.bySource} themeVersion={themeVersion} /> : <Skeleton h={220} />}
        </Panel>
        <Panel title="Contact Funnel">
          {analytics ? <FunnelDonut funnel={analytics.funnel} themeVersion={themeVersion} /> : <Skeleton h={160} />}
        </Panel>
      </div>

      {/* Per-layer sections — each reports connection state, not invented data. */}
      <SocialSection status={status} analytics={analytics} />
      <SeoSection status={status} reviews={reviews} />
      <AdsSection status={status} campaigns={campaigns} />

      {/* Tech stack */}
      <section id="stack" style={{ scrollMarginTop: 76, marginTop: 30 }}>
        <SectionLabel>Marketing System · Tech Stack</SectionLabel>
        {status ? <StackPanel status={status} /> : <Skeleton h={240} />}
      </section>

      {/* Working area */}
      <div className="grid" style={{ gridTemplateColumns: "minmax(0,1.5fr) minmax(0,1fr)", gap: 18, alignItems: "start", marginTop: 26 }}>
        <div className="grid" style={{ gap: 18 }}>
          <section id="reports" style={{ scrollMarginTop: 76 }}>
            <Panel title="Owner Summary Report"><OwnerReportCard report={report} /></Panel>
          </section>
          <section id="crm" style={{ scrollMarginTop: 76 }}>
            <Panel title="CRM Contacts" right={<span className="muted tnum" style={{ fontSize: 12 }}>{contacts.length} total</span>}>
              <ContactsTable contacts={contacts} />
            </Panel>
          </section>
          <Reviews reviews={reviews} />
        </div>
        <div className="grid" style={{ gap: 18 }}>
          <section id="content" style={{ scrollMarginTop: 76 }}>
            <Panel title="Run an Action"><ActionComposer onDone={refresh} /></Panel>
          </section>
          <section id="activity" style={{ scrollMarginTop: 76 }}>
            <Panel title="Task Queue" right={<span className="muted tnum" style={{ fontSize: 12 }}>{queueSummary(analytics)}</span>}>
              <TaskList tasks={tasks} />
            </Panel>
          </section>
        </div>
      </div>

      <Footer status={status} />
    </Shell>
  );
}

function Reviews({ reviews }: { reviews: Review[] }) {
  if (!reviews.length) return null;
  return (
    <Panel title="Reviews">
      <div className="grid" style={{ gap: 10 }}>
        {reviews.slice(0, 4).map((r) => (
          <div key={r.id} style={{ padding: "11px 13px", borderRadius: 11, background: "var(--tint-grey)" }}>
            <div className="between" style={{ marginBottom: 4 }}>
              <span style={{ fontWeight: 600, fontSize: 13 }}>{r.author}</span>
              <span style={{ color: "var(--amber)", fontSize: 12 }} aria-label={`${r.rating} of 5`}>{"★".repeat(r.rating)}<span className="muted">{"★".repeat(5 - r.rating)}</span></span>
            </div>
            <div className="muted" style={{ fontSize: 12.5 }}>{r.text}</div>
          </div>
        ))}
      </div>
    </Panel>
  );
}

function Footer({ status }: { status: SystemStatus | null }) {
  if (!status) return null;
  return (
    <footer className="row" style={{ gap: 18, flexWrap: "wrap", marginTop: 28, paddingTop: 16, borderTop: "1px solid var(--border)", fontSize: 12 }}>
      <span className="muted">queue: {status.core.queue.backend}</span>
      <span className="muted">db: {status.core.database.backend}</span>
      <span className="muted">model: {status.core.claude.model}</span>
      <span className="muted" style={{ marginLeft: "auto" }}>env: {status.env}</span>
    </footer>
  );
}

function queueSummary(a: Analytics | null): string {
  if (!a) return "—";
  const s = a.taskStats;
  return `${s.succeeded ?? 0} done · ${s.queued ?? 0} queued`;
}
