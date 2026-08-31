"use client";
/**
 * Portfolio command centre — the three-business view.
 *
 * Information hierarchy, deliberately: are they alive → what needs me →
 * how are we doing → which business → what is still fake. Numbers come last
 * because a number you cannot act on is decoration.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { ThemeToggle } from "../components/ThemeToggle";
import { RollupRow } from "../components/portfolio/RollupRow";
import { ApprovalQueue } from "../components/portfolio/ApprovalQueue";
import { BusinessGrid, SetupChecklist } from "../components/portfolio/BusinessGrid";
import { ConnectAccounts } from "../components/portfolio/ConnectAccounts";
import { BusinessTab, HealthDot } from "../components/portfolio/bits";
import { api } from "../lib/api";
import {
  BUSINESSES, BUSINESS_BY_SLUG, toUiApproval,
  type Approval, type BusinessSlug,
} from "../lib/businesses";

type Scope = BusinessSlug | "all";

export default function PortfolioPage() {
  const [scope, setScope] = useState<Scope>("all");
  const [approvals, setApprovals] = useState<readonly Approval[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  /**
   * One request per business rather than one for all three.
   *
   * The scoped endpoint is the only one that returns approval *content*, and
   * keeping it that way is what makes a cross-tenant leak structurally
   * impossible rather than merely unlikely. Three small requests is a cheap
   * price for that; the roll-up counts come from `/api/portfolio` separately.
   */
  const load = useCallback(async () => {
    try {
      const results = await Promise.all(
        BUSINESSES.map(async (b) => {
          const { approvals: rows } = await api.approvals(b.slug);
          return rows.map((row) => toUiApproval(row, b.slug));
        }),
      );
      setApprovals(results.flat());
      setError(null);
    } catch (err) {
      // Keep whatever was already on screen — blanking the queue because one
      // refresh failed would look like "you are clear" when you are not.
      setError(err instanceof Error ? err.message : "could not reach the API");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const decide = useCallback(
    async (item: Approval, decision: "approved" | "rejected") => {
      await api.decide(item.business, item.id, decision);
      // Refetch rather than patching local state: if the server disagreed
      // (already decided elsewhere), its answer is the one that is true.
      await load();
    },
    [load],
  );

  const pendingByBusiness = useMemo(() => {
    const counts = {} as Record<BusinessSlug, number>;
    for (const b of BUSINESSES) counts[b.slug] = 0;
    for (const a of approvals) {
      if ((a.status ?? "pending") === "pending") counts[a.business] += 1;
    }
    return counts;
  }, [approvals]);

  const isPending = (a: Approval) => (a.status ?? "pending") === "pending";
  const inScope = (a: Approval) => scope === "all" || a.business === scope;
  const pendingTotal = approvals.filter(isPending).length;
  const pendingScoped = scope === "all" ? pendingTotal : pendingByBusiness[scope];
  const publishedScoped = approvals.filter((a) => a.status === "published" && inScope(a)).length;
  const urgent = approvals.filter(
    (a) => a.urgent && isPending(a) && (scope === "all" || a.business === scope),
  );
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
            <a href="/" className="btn" style={{ height: 30, paddingInline: 11, fontSize: 12 }}>
              ← Dashboard
            </a>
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

        <RollupRow scope={scope} published={publishedScoped} pending={pendingScoped} />

        <div
          className="grid"
          style={{ gridTemplateColumns: "minmax(0,1.55fr) minmax(0,1fr)", gap: 18, alignItems: "start" }}
        >
          <div id="queue" style={{ scrollMarginTop: 120 }}>
            <ApprovalQueue
              approvals={approvals}
              scope={scope}
              onDecide={decide}
              loading={loading}
              error={error}
            />
          </div>

          <div className="grid" style={{ gap: 18 }}>
            {scope === "all" ? (
              <BusinessGrid onSelect={setScope} pendingByBusiness={pendingByBusiness} />
            ) : (
              <ScopedDetail slug={scope} published={publishedScoped} pending={pendingScoped} />
            )}
            {/* Credentials are per business, so connecting them only makes
                sense once one is selected. The all-businesses view keeps the
                read-only checklist, plus a pointer to where connecting
                actually happens — otherwise arriving here looking for it
                lands on a panel that only reports status. */}
            <div id="connect" style={{ scrollMarginTop: 120, display: "grid", gap: 12 }}>
              {scope === "all" ? (
                <>
                  <div className="panel" style={{ padding: "12px 16px", display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
                    <span style={{ fontSize: 13, fontWeight: 600 }}>Connect an account</span>
                    <span className="muted" style={{ fontSize: 12.5 }}>
                      Credentials are stored per business — pick one to connect its accounts:
                    </span>
                    <span className="row" style={{ gap: 6, marginLeft: "auto" }}>
                      {BUSINESSES.map((b) => (
                        <button
                          key={b.slug}
                          className="btn"
                          style={{ height: 30, paddingInline: 11, fontSize: 12 }}
                          onClick={() => setScope(b.slug)}
                        >
                          {b.short}
                        </button>
                      ))}
                    </span>
                  </div>
                  <SetupChecklist scope={scope} />
                </>
              ) : (
                <ConnectAccounts slug={scope} />
              )}
            </div>
          </div>
        </div>

        <footer
          className="row"
          style={{ gap: 18, flexWrap: "wrap", paddingTop: 14, borderTop: "1px solid var(--border)", fontSize: 12 }}
        >
          {/* Precise about which half is real. "demo data" across the board was
              true yesterday and would now be a lie about the queue; "live"
              across the board would be a lie about the metrics. */}
          <span className="muted">approvals: live</span>
          <span className="muted">metrics: demo until GA4 connects</span>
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
function ScopedDetail({
  slug, published, pending,
}: {
  slug: BusinessSlug; published: number; pending: number;
}) {
  const b = BUSINESS_BY_SLUG[slug];
  const accent = `var(${b.accent})`;

  // Search impressions used to sit here on a made-up figure. It is named but
  // left blank instead — knowing a number is missing is useful; being handed a
  // fictional one is not.
  const rows: ReadonlyArray<[string, string]> = [
    ["Model", b.model],
    ["Measured on", b.primaryMetricLabel.toLowerCase()],
    ["Published", String(published)],
    ["Awaiting approval", String(pending)],
    ["Search impressions", "— needs Search Console"],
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
