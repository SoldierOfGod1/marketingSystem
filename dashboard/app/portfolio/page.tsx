"use client";
/**
 * Portfolio command centre — the three-business view.
 *
 * Information hierarchy, deliberately: are they alive → what needs me →
 * how are we doing → which business → what is still fake. Numbers come last
 * because a number you cannot act on is decoration.
 */
import { useMemo, useState } from "react";
import { ThemeToggle } from "../components/ThemeToggle";
import { RollupRow } from "../components/portfolio/RollupRow";
import { ApprovalQueue } from "../components/portfolio/ApprovalQueue";
import { BusinessGrid, SetupChecklist } from "../components/portfolio/BusinessGrid";
import { BusinessTab, HealthDot } from "../components/portfolio/bits";
import {
  BUSINESSES, BUSINESS_BY_SLUG, DEMO_APPROVALS, DEMO_METRICS, METRICS_BY_SLUG,
  type BusinessSlug,
} from "../lib/businesses";

type Scope = BusinessSlug | "all";

export default function PortfolioPage() {
  const [scope, setScope] = useState<Scope>("all");

  const pendingByBusiness = useMemo(() => {
    const counts = {} as Record<BusinessSlug, number>;
    for (const b of BUSINESSES) counts[b.slug] = 0;
    for (const a of DEMO_APPROVALS) counts[a.business] += 1;
    return counts;
  }, []);

  const pendingTotal = DEMO_APPROVALS.length;
  const pendingScoped = scope === "all" ? pendingTotal : pendingByBusiness[scope];
  const urgent = DEMO_APPROVALS.filter((a) => a.urgent && (scope === "all" || a.business === scope));
  const scoped = scope === "all" ? null : BUSINESS_BY_SLUG[scope];
  const troubled = BUSINESSES.filter((b) => b.health !== "ok");

  return (
    <div style={{ position: "relative", zIndex: 1, minHeight: "100dvh" }}>
      <header
        style={{
          position: "sticky", top: 0, zIndex: 10,
          background: "var(--bg)", borderBottom: "1px solid var(--border)",
          padding: "14px 26px 0",
        }}
      >
        <div className="between" style={{ marginBottom: 12, gap: 14, flexWrap: "wrap" }}>
          <div className="row" style={{ gap: 12, minWidth: 0 }}>
            <div>
              <h1 style={{ fontSize: 18, fontWeight: 700, letterSpacing: "-0.02em" }}>
                {scoped ? scoped.name : "Portfolio"}
              </h1>
              <div className="muted" style={{ fontSize: 12 }}>
                {scoped ? scoped.tagline : "Three businesses, one cockpit"}
              </div>
            </div>
          </div>

          <div className="row" style={{ gap: 10 }}>
            <span className="row" style={{ gap: 6 }}>
              {BUSINESSES.map((b) => <HealthDot key={b.slug} health={b.health} size={8} />)}
            </span>
            <span className="muted" style={{ fontSize: 12 }}>
              {troubled.length === 0 ? "all healthy" : `${troubled.length} need attention`}
            </span>
            <ThemeToggle />
          </div>
        </div>

        <nav className="row" style={{ gap: 6, overflowX: "auto", paddingBottom: 10 }} aria-label="Business">
          <BusinessTab business={null} active={scope === "all"} onClick={() => setScope("all")} count={pendingTotal} />
          {BUSINESSES.map((b) => (
            <BusinessTab
              key={b.slug}
              business={b}
              active={scope === b.slug}
              onClick={() => setScope(b.slug)}
              count={pendingByBusiness[b.slug]}
            />
          ))}
        </nav>
      </header>

      <main style={{ padding: "20px 26px 60px", display: "grid", gap: 18 }}>
        {/* What needs me — before any metric. */}
        {pendingScoped > 0 && (
          <div
            className="panel fade-in-up"
            style={{
              padding: "13px 18px", display: "flex", alignItems: "center", gap: 12,
              flexWrap: "wrap",
              borderLeft: `3px solid ${urgent.length ? "var(--neg)" : "var(--amber)"}`,
            }}
          >
            <span style={{ fontSize: 16 }} aria-hidden>{urgent.length ? "🔥" : "✍️"}</span>
            <span style={{ fontSize: 13.5, fontWeight: 600 }}>
              {pendingScoped} {pendingScoped === 1 ? "item is" : "items are"} waiting for your approval
            </span>
            {urgent.length > 0 && (
              <span className="badge b-red">
                {urgent.length} urgent — {urgent[0].title}
              </span>
            )}
            <a href="#queue" className="btn btn-primary" style={{ height: 32, paddingInline: 14, marginLeft: "auto" }}>
              Review now
            </a>
          </div>
        )}

        {/* Site-level defect, surfaced not buried. */}
        {(scope === "all" || scope === "novavida") && (
          <div
            className="panel fade-in-up"
            style={{ padding: "13px 18px", borderLeft: "3px solid var(--neg)", display: "flex", gap: 12, alignItems: "flex-start", flexWrap: "wrap" }}
          >
            <span style={{ fontSize: 16 }} aria-hidden>⚠️</span>
            <div style={{ minWidth: 240, flex: 1 }}>
              <div style={{ fontSize: 13.5, fontWeight: 600, marginBottom: 2 }}>
                NovaVida is invisible to Google
              </div>
              <div className="muted" style={{ fontSize: 12.5, lineHeight: 1.45 }}>
                The site builds itself in the visitor&apos;s browser, so search engines receive an empty page
                and every shared link previews blank. For a consultancy that grows by being found, this is
                the whole business. Fix is queued: prerender at build time. Source is local.
              </div>
            </div>
            <span className="badge b-red" style={{ alignSelf: "center" }}>fix queued</span>
          </div>
        )}

        <RollupRow metrics={DEMO_METRICS} scope={scope} />

        <div
          className="grid"
          style={{ gridTemplateColumns: "minmax(0,1.55fr) minmax(0,1fr)", gap: 18, alignItems: "start" }}
        >
          <div id="queue" style={{ scrollMarginTop: 120 }}>
            <ApprovalQueue approvals={DEMO_APPROVALS} scope={scope} />
          </div>

          <div className="grid" style={{ gap: 18 }}>
            {scope === "all" ? (
              <BusinessGrid onSelect={setScope} />
            ) : (
              <ScopedDetail slug={scope} />
            )}
            <SetupChecklist scope={scope} />
          </div>
        </div>

        <footer
          className="row"
          style={{ gap: 18, flexWrap: "wrap", paddingTop: 14, borderTop: "1px solid var(--border)", fontSize: 12 }}
        >
          <span className="muted">mode: demo data</span>
          <span className="muted">autonomy: draft → your approval → publish</span>
          <span className="muted">currency: ZAR</span>
          <span className="muted" style={{ marginLeft: "auto" }}>
            plan: docs/plans/2026-08-01-three-business-marketing-platform.md
          </span>
        </footer>
      </main>
    </div>
  );
}

/** Single-business context card. Replaces the comparison grid when scoped. */
function ScopedDetail({ slug }: { slug: BusinessSlug }) {
  const b = BUSINESS_BY_SLUG[slug];
  const m = METRICS_BY_SLUG[slug];
  const accent = `var(${b.accent})`;

  const rows: ReadonlyArray<[string, string]> = [
    ["Model", b.model],
    ["Measured on", b.primaryMetricLabel.toLowerCase()],
    ["Published this month", String(m.published)],
    ["Awaiting approval", String(m.pendingApproval)],
    ["Search impressions", m.searchImpressions.toLocaleString()],
  ];

  return (
    <section className="panel" style={{ padding: "18px 20px", borderTop: `2px solid ${accent}` }}>
      <div className="between" style={{ marginBottom: 14 }}>
        <h3 className="panel-title">{b.short}</h3>
        <a href={b.url} target="_blank" rel="noreferrer" className="btn" style={{ height: 30, paddingInline: 11, fontSize: 12 }}>
          Visit site ↗
        </a>
      </div>

      <div className="grid" style={{ gap: 0 }}>
        {rows.map(([label, value]) => (
          <div key={label} className="between" style={{ padding: "8px 0", borderBottom: "1px solid var(--border)", fontSize: 12.5 }}>
            <span className="muted">{label}</span>
            <span className="tnum" style={{ fontWeight: 600 }}>{value}</span>
          </div>
        ))}
      </div>

      {b.healthNote && (
        <div
          style={{
            marginTop: 14, padding: "10px 12px", borderRadius: 10, fontSize: 12.5, lineHeight: 1.45,
            background: "var(--tint-grey)",
            color: b.health === "down" ? "var(--neg)" : "var(--amber)",
          }}
        >
          {b.healthNote}
        </div>
      )}

      <div className="muted" style={{ fontSize: 11.5, marginTop: 14, lineHeight: 1.45 }}>
        Brand voice and rules: <code style={{ fontFamily: "var(--font-mono)" }}>businesses/{b.slug}/brand.md</code>
      </div>
    </section>
  );
}
