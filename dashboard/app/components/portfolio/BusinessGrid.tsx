"use client";
/**
 * Side-by-side comparison of the three businesses, and the live setup checklist.
 * The comparison bar is share-of-portfolio, not absolute — the point is "who is
 * carrying this month", which a raw number buries.
 */
import { Panel } from "../primitives";
import { Sparkline, DeltaPill, HealthDot } from "./bits";
import {
  BUSINESSES, BUSINESS_BY_SLUG, METRICS_BY_SLUG, MODE_META, SOURCES,
  blockRate, compact, zar,
  type BusinessSlug,
} from "../../lib/businesses";

export function BusinessGrid({ onSelect }: { onSelect: (slug: BusinessSlug) => void }) {
  const total = BUSINESSES.reduce((acc, b) => acc + METRICS_BY_SLUG[b.slug].visitors, 0);

  return (
    <Panel title="Per business" right={<span className="muted" style={{ fontSize: 12 }}>share of portfolio traffic</span>}>
      <div className="grid" style={{ gap: 12 }}>
        {BUSINESSES.map((b, i) => {
          const m = METRICS_BY_SLUG[b.slug];
          const share = total ? m.visitors / total : 0;
          const accent = `var(${b.accent})`;

          return (
            <button
              key={b.slug}
              onClick={() => onSelect(b.slug)}
              className="card-hover fade-in-up"
              style={{
                textAlign: "left", width: "100%", display: "block",
                padding: "14px 16px", borderRadius: 12,
                background: "var(--bg)", border: "1px solid var(--border)",
                animationDelay: `${i * 70}ms`,
              }}
            >
              <div className="between" style={{ marginBottom: 9, gap: 10 }}>
                <span className="row" style={{ gap: 8, minWidth: 0 }}>
                  <HealthDot health={b.health} size={8} />
                  <span style={{ fontWeight: 600, fontSize: 13.5 }}>{b.short}</span>
                  <span className="muted" style={{ fontSize: 11.5, whiteSpace: "nowrap" }}>{b.model}</span>
                </span>
                <Sparkline points={m.series} color={accent} width={92} height={26} fill={false} />
              </div>

              <div className="row" style={{ gap: 10, marginBottom: 8 }}>
                <div style={{ flex: 1, height: 6, borderRadius: 4, background: "var(--tint-grey)", overflow: "hidden" }}>
                  <div style={{ width: `${Math.max(2, share * 100)}%`, height: "100%", borderRadius: 4, background: accent, transition: "width .6s ease" }} />
                </div>
                <span className="tnum" style={{ fontSize: 13, fontWeight: 600, minWidth: 52, textAlign: "right" }}>
                  {compact(m.visitors)}
                </span>
                <DeltaPill delta={m.visitorsDelta} />
              </div>

              <div className="row" style={{ gap: 16, fontSize: 11.5, flexWrap: "wrap" }}>
                <span className="muted">{b.primaryMetricLabel} <span className="tnum" style={{ color: "var(--text)", fontWeight: 600 }}>{m.primary}</span></span>
                {m.revenue > 0 && (
                  <span className="muted">Revenue <span className="tnum" style={{ color: "var(--text)", fontWeight: 600 }}>{zar(m.revenue)}</span></span>
                )}
                <span className="muted">Ad-block <span className="tnum" style={{ color: "var(--text)", fontWeight: 600 }}>{Math.round(blockRate(m) * 100)}%</span></span>
                {m.pendingApproval > 0 && <span className="badge b-amber">{m.pendingApproval} to approve</span>}
              </div>

              {b.healthNote && (
                <div
                  style={{
                    marginTop: 9, fontSize: 12, lineHeight: 1.4,
                    color: b.health === "down" ? "var(--neg)" : "var(--amber)",
                  }}
                >
                  {b.healthNote}
                </div>
              )}
            </button>
          );
        })}
      </div>
    </Panel>
  );
}

/** The live twin of businesses/SETUP.md. Answers "what is still fake?" honestly. */
export function SetupChecklist({ scope }: { scope: BusinessSlug | "all" }) {
  const slugs: BusinessSlug[] = scope === "all" ? BUSINESSES.map((b) => b.slug) : [scope];
  const cells = SOURCES.flatMap((s) => slugs.map((slug) => s.perBusiness[slug]));
  const liveCount = cells.filter((c) => c === "live").length;

  return (
    <Panel
      title="Data sources"
      right={
        <span className="badge b-amber tnum">
          {liveCount}/{cells.length} live
        </span>
      }
    >
      <div className="muted" style={{ fontSize: 12, marginBottom: 12, lineHeight: 1.45 }}>
        Every number above is simulated until these turn green. Nothing breaks when a key
        lands — the adapter flips from demo to live with no redeploy.
      </div>

      <div className="grid" style={{ gap: 8 }}>
        {SOURCES.map((s) => (
          <div key={s.id} style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: 10, alignItems: "center", padding: "7px 0", borderBottom: "1px solid var(--border)" }}>
            <div style={{ minWidth: 0 }}>
              <div className="row" style={{ gap: 7 }}>
                <span style={{ fontSize: 12.5, fontWeight: 600 }}>{s.label}</span>
                {s.cost && <span className="badge b-orange">{s.cost}</span>}
              </div>
              <div className="muted" style={{ fontSize: 11.5 }}>{s.detail}</div>
            </div>
            <div className="row" style={{ gap: 5 }}>
              {slugs.map((slug) => {
                const mode = s.perBusiness[slug];
                const meta = MODE_META[mode];
                return (
                  <span
                    key={slug}
                    className={`badge ${meta.badge}`}
                    title={`${BUSINESS_BY_SLUG[slug].short}: ${meta.label}`}
                    style={{ fontSize: 10.5, padding: "1px 7px" }}
                  >
                    {scope === "all" ? BUSINESS_BY_SLUG[slug].short.slice(0, 4) : meta.label}
                  </span>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      <div className="muted" style={{ fontSize: 11.5, marginTop: 12, lineHeight: 1.45 }}>
        Full instructions in <code style={{ fontFamily: "var(--font-mono)" }}>businesses/SETUP.md</code>. Start with Block 1 — it unlocks every number on this page.
      </div>
    </Panel>
  );
}
