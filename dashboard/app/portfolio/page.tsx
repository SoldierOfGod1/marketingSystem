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
import { AppFrame, TopBar } from "../components/Shell";
import { RollupRow } from "../components/portfolio/RollupRow";
import { ApprovalQueue } from "../components/portfolio/ApprovalQueue";
import { BusinessGrid, SetupChecklist } from "../components/portfolio/BusinessGrid";
import { ConnectAccounts } from "../components/portfolio/ConnectAccounts";
import { BizMark, BusinessTab, HealthDot } from "../components/portfolio/bits";
import { ToniChat } from "../components/portfolio/ToniChat";
import { YoutubeLive } from "../components/portfolio/YoutubeLive";
import { ToniRunWarning } from "../components/portfolio/ToniRunWarning";
import { VideoScoreboard } from "../components/portfolio/VideoScoreboard";
import { IconBell, IconCheck, IconBolt, IconGlobe } from "../components/icons";
import { api } from "../lib/api";
import {
  BUSINESSES, BUSINESS_BY_SLUG, toUiApproval,
  type Approval, type BusinessSlug,
} from "../lib/businesses";

type Scope = BusinessSlug | "all";

export default function PortfolioPage() {
  const [scope, setScope] = useState<Scope>("all");
  /** Bumped after Toni posts, so the channel panel re-reads YouTube at once. */
  const [channelRefresh, setChannelRefresh] = useState(0);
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
    async (item: Approval, decision: "approved" | "rejected", scheduledFor?: string) => {
      await api.decide(item.business, item.id, decision, scheduledFor);
      // Refetch rather than patching local state: if the server disagreed
      // (already decided elsewhere), its answer is the one that is true.
      await load();
    },
    [load],
  );

  const unschedule = useCallback(
    async (item: Approval) => {
      await api.unschedule(item.business, item.id);
      await load();
    },
    [load],
  );

  const retry = useCallback(
    async (item: Approval) => {
      await api.retry(item.business, item.id);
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

  const reviewButton = (
    <a href="#queue" className="btn btn-primary btn-lg">
      <IconCheck width={17} height={17} />
      {pendingScoped > 0 ? `Review ${pendingScoped} waiting` : "Open the queue"}
    </a>
  );

  return (
    <AppFrame
      page="portfolio"
      active="portfolio"
      pendingCount={pendingTotal}
      mobileAction={<ThemeToggle />}
    >
      <TopBar
        title={
          <span className="row" style={{ gap: 12, display: "inline-flex" }}>
            {scoped && <BizMark business={scoped} size={34} />}
            {scoped ? scoped.name : "Portfolio"}
          </span>
        }
        subtitle={
          <span className="row" style={{ gap: 10, display: "inline-flex", flexWrap: "wrap" }}>
            <span>{scoped ? scoped.tagline : "Three businesses, one cockpit"}</span>
            <span className="row" style={{ gap: 5, display: "inline-flex" }}>
              {BUSINESSES.map((b) => <HealthDot key={b.slug} health={b.health} size={7} />)}
              <span style={{ marginLeft: 3 }}>
                {troubled.length === 0 ? "all healthy" : `${troubled.length} need attention`}
              </span>
            </span>
          </span>
        }
        actions={
          <>
            {reviewButton}
            <a href="#queue" className="btn icon-btn" aria-label={`${pendingTotal} items waiting for approval`}>
              <IconBell width={17} height={17} />
              {pendingTotal > 0 && <span className="ping" />}
            </a>
            <span className="hide-sm"><ThemeToggle /></span>
          </>
        }
      />

      <main className="content" style={{ display: "grid", gap: 20 }}>
        <nav className="segment" aria-label="Business">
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

        {/* What needs me — before any metric. */}
        {pendingScoped > 0 && (
          <div
            className="panel fade-in-up"
            style={{
              padding: "14px 18px", display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap",
              background: urgent.length
                ? "linear-gradient(100deg, rgba(244,91,114,.14), var(--panel) 55%)"
                : "linear-gradient(100deg, rgba(var(--accent-rgb),.16), var(--panel) 55%)",
              borderColor: urgent.length ? "rgba(244,91,114,.35)" : "rgba(var(--accent-rgb),.35)",
            }}
          >
            <span
              className="kpi-icon"
              style={{ ["--kpi-accent" as string]: urgent.length ? "var(--neg)" : "var(--accent-2)", width: 36, height: 36 }}
              aria-hidden
            >
              {urgent.length ? <IconBolt width={18} height={18} /> : <IconCheck width={18} height={18} />}
            </span>
            <div style={{ minWidth: 0, flex: "1 1 220px" }}>
              <div style={{ fontSize: 14.5, fontWeight: 600 }}>
                {pendingScoped} {pendingScoped === 1 ? "item is" : "items are"} waiting for your approval
              </div>
              {urgent.length > 0 && (
                <div style={{ fontSize: 12.5, color: "var(--neg)", marginTop: 2 }}>
                  {urgent.length} urgent — {urgent[0].title}
                </div>
              )}
            </div>
            <a href="#queue" className="btn btn-primary">Review now</a>
          </div>
        )}

        {/* Site-level defect, surfaced not buried. */}
        {(scope === "all" || scope === "novavida") && (
          <div
            className="panel fade-in-up"
            style={{
              padding: "14px 18px", display: "flex", gap: 14, alignItems: "flex-start", flexWrap: "wrap",
              background: "linear-gradient(100deg, rgba(244,91,114,.09), var(--panel) 50%)",
            }}
          >
            <span className="kpi-icon" style={{ ["--kpi-accent" as string]: "var(--neg)", width: 36, height: 36 }} aria-hidden>
              <IconGlobe width={18} height={18} />
            </span>
            <div style={{ minWidth: 220, flex: 1 }}>
              <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 3 }}>
                NovaVida is invisible to Google
              </div>
              <div className="muted" style={{ fontSize: 12.5, lineHeight: 1.5, maxWidth: 760 }}>
                The site builds itself in the visitor&apos;s browser, so search engines receive an empty page
                and every shared link previews blank. For a consultancy that grows by being found, this is
                the whole business. Fix is queued: prerender at build time. Source is local.
              </div>
            </div>
            <span className="badge b-red" style={{ alignSelf: "center" }}>Fix queued</span>
          </div>
        )}

        {/* Keyed on scope so switching business crossfades the numbers instead of snapping. */}
        <div key={scope} className="swap-in">
          <RollupRow scope={scope} published={publishedScoped} pending={pendingScoped} />
        </div>

        <div className="cols-portfolio">
          <div id="queue" style={{ scrollMarginTop: 90, minWidth: 0, display: "grid", gap: 18 }}>
            {scope === "curiosity-chronicles" && <ToniChat onPosted={() => setChannelRefresh((n) => n + 1)} />}
            <ApprovalQueue
              approvals={approvals}
              scope={scope}
              onDecide={decide}
        onRetry={retry}
        onUnschedule={unschedule}
              loading={loading}
              error={error}
            />
          </div>

          <div key={`side-${scope}`} className="grid swap-in" style={{ gap: 18, minWidth: 0 }}>
            {scope === "all" ? (
              <BusinessGrid onSelect={setScope} pendingByBusiness={pendingByBusiness} />
            ) : (
              <>
                {scope === "curiosity-chronicles" && <ToniRunWarning />}
                {scope === "curiosity-chronicles" && <YoutubeLive slug={scope} refreshKey={channelRefresh} />}
                {scope === "curiosity-chronicles" && <VideoScoreboard />}
                <ScopedDetail slug={scope} published={publishedScoped} pending={pendingScoped} />
              </>
            )}
            {/* Credentials are per business, so connecting them only makes
                sense once one is selected. The all-businesses view keeps the
                read-only checklist, plus a pointer to where connecting
                actually happens — otherwise arriving here looking for it
                lands on a panel that only reports status. */}
            <div id="connect" style={{ scrollMarginTop: 90, display: "grid", gap: 14 }}>
              {scope === "all" ? (
                <>
                  <div className="panel" style={{ padding: "16px 18px", display: "grid", gap: 10 }}>
                    <div>
                      <div style={{ fontSize: 14, fontWeight: 600 }}>Connect an account</div>
                      <div className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>
                        Credentials are stored per business — pick one to connect its accounts:
                      </div>
                    </div>
                    <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                      {BUSINESSES.map((b) => (
                        <button
                          key={b.slug}
                          className="btn"
                          style={{ height: 34, paddingInline: 10, fontSize: 12.5 }}
                          onClick={() => setScope(b.slug)}
                        >
                          <BizMark business={b} size={18} />
                          {b.short}
                        </button>
                      ))}
                    </div>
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
          style={{ gap: 18, flexWrap: "wrap", paddingTop: 16, borderTop: "1px solid var(--border)", fontSize: 12 }}
        >
          {/* Precise about which half is real. "demo data" across the board was
              true yesterday and would now be a lie about the queue; "live"
              across the board would be a lie about the metrics. */}
          <span className="muted">approvals: live</span>
          <span className="muted">metrics: demo until GA4 connects</span>
          <span className="muted">autonomy: draft → your approval → publish</span>
          <span className="muted">currency: ZAR</span>
          <span className="muted" style={{ marginLeft: "auto", overflowWrap: "anywhere" }}>
            plan: docs/plans/2026-08-01-three-business-marketing-platform.md
          </span>
        </footer>
      </main>
    </AppFrame>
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
    <section
      className="panel"
      style={{
        padding: "20px 22px",
        background: `radial-gradient(120% 90% at 100% 0%, color-mix(in srgb, ${accent} 14%, transparent), transparent 60%), var(--panel)`,
      }}
    >
      <div className="between" style={{ marginBottom: 16 }}>
        <span className="row" style={{ gap: 10, minWidth: 0 }}>
          <BizMark business={b} size={30} />
          <h3 className="panel-title">{b.short}</h3>
          <HealthDot health={b.health} size={7} />
        </span>
        <a href={b.url} target="_blank" rel="noreferrer" className="btn" style={{ height: 32, paddingInline: 12, fontSize: 12.5 }}>
          Visit site ↗
        </a>
      </div>

      <div className="grid" style={{ gap: 0 }}>
        {rows.map(([label, value]) => (
          <div key={label} className="between" style={{ padding: "10px 0", borderBottom: "1px solid var(--border)", fontSize: 13 }}>
            <span className="muted">{label}</span>
            <span className="tnum" style={{ fontWeight: 600, textAlign: "right" }}>{value}</span>
          </div>
        ))}
      </div>

      {b.healthNote && (
        <div
          className={b.health === "down" ? "badge b-red" : "badge b-amber"}
          style={{ marginTop: 14, display: "block", whiteSpace: "normal", borderRadius: 10, padding: "10px 12px", fontSize: 12.5, fontWeight: 500, lineHeight: 1.45 }}
        >
          {b.healthNote}
        </div>
      )}

      <div className="muted" style={{ fontSize: 12, marginTop: 14, lineHeight: 1.45 }}>
        Brand voice and rules: <code>businesses/{b.slug}/brand.md</code>
      </div>
    </section>
  );
}
