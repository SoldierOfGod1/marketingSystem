"use client";
/**
 * Side-by-side comparison of the three businesses, and the live setup checklist.
 * The comparison bar is share-of-portfolio, not absolute — the point is "who is
 * carrying this month", which a raw number buries.
 */
import { Panel } from "../primitives";
import { BizMark, HealthDot } from "./bits";
import {
  BUSINESSES, BUSINESS_BY_SLUG, MODE_META, SOURCES,
  type BusinessSlug,
} from "../../lib/businesses";

/**
 * Side-by-side comparison of the three businesses.
 *
 * Share-of-traffic bars lived here until GA4 was expected to feed them. It does
 * not yet, so they are gone rather than filled with something invented — what
 * remains is what is actually known: health, model, and how many items each
 * business has waiting for you.
 */
export function BusinessGrid({
  onSelect, pendingByBusiness,
}: {
  onSelect: (slug: BusinessSlug) => void;
  pendingByBusiness: Record<BusinessSlug, number>;
}) {
  return (
    <Panel title="Per business" right={<span className="muted" style={{ fontSize: 12 }}>traffic comparison needs GA4</span>}>
      <div className="grid" style={{ gap: 12 }}>
        {BUSINESSES.map((b, i) => {
          const pending = pendingByBusiness[b.slug] ?? 0;
          const accent = `var(${b.accent})`;

          return (
            <button
              key={b.slug}
              onClick={() => onSelect(b.slug)}
              className="card-hover fade-in-up"
              style={{
                textAlign: "left", width: "100%", display: "block",
                padding: "14px 16px", borderRadius: 14,
                background: `linear-gradient(110deg, color-mix(in srgb, ${accent} 10%, transparent), transparent 55%), var(--panel-2)`,
                border: "1px solid var(--border)",
                animationDelay: `${i * 70}ms`,
              }}
            >
              <div className="between" style={{ marginBottom: 9, gap: 10 }}>
                <span className="row" style={{ gap: 10, minWidth: 0 }}>
                  <BizMark business={b} size={30} />
                  <span style={{ minWidth: 0 }}>
                    <span style={{ display: "block", fontWeight: 600, fontSize: 14 }}>{b.short}</span>
                    <span className="muted" style={{ display: "block", fontSize: 12 }}>{b.model}</span>
                  </span>
                </span>
                <HealthDot health={b.health} size={8} />
              </div>

              <div className="row" style={{ gap: 16, fontSize: 11.5, flexWrap: "wrap" }}>
                <span className="muted">
                  Measured on <span style={{ color: "var(--text)", fontWeight: 600 }}>{b.primaryMetricLabel.toLowerCase()}</span>
                </span>
                {pending > 0
                  ? <span className="badge b-amber">{pending} to approve</span>
                  : <span className="muted">nothing waiting</span>}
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
        The approval queue is live. The traffic, revenue and search tiles stay blank until
        the sources below turn green — they show what to connect rather than a number
        nobody measured.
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
