import type { Analytics } from "../lib/api";
import { Delta, Empty, fmt } from "./primitives";

export function KpiRow({ kpis }: { kpis: Analytics["kpis"] }) {
  if (!kpis.length) return <Empty label="No metrics yet." />;
  return (
    <div
      className="grid"
      style={{ gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 12 }}
    >
      {kpis.map((k) => (
        <div key={k.label} className="card card-pad" style={{ background: "var(--surface-2)" }}>
          <div className="dim" style={{ fontSize: 12.5, marginBottom: 6 }}>{k.label}</div>
          <div className="between">
            <span className="tnum" style={{ fontSize: 26, fontWeight: 700, letterSpacing: "-0.02em" }}>
              {fmt(k.value, k.unit)}
            </span>
            <Delta delta={k.delta} />
          </div>
        </div>
      ))}
    </div>
  );
}

const STAGE_COLOR: Record<string, string> = {
  lead: "var(--info)",
  prospect: "var(--layer-content)",
  customer: "var(--live)",
  churned: "var(--text-3)",
};

export function Funnel({ funnel }: { funnel: Analytics["funnel"] }) {
  const max = Math.max(1, ...funnel.map((f) => f.count));
  const total = funnel.reduce((s, f) => s + f.count, 0);
  if (total === 0) return <Empty label="No contacts in the CRM yet." />;
  return (
    <div className="grid" style={{ gap: 12 }} role="img" aria-label={`Contact funnel: ${funnel.map((f) => `${f.stage} ${f.count}`).join(", ")}`}>
      {funnel.map((f) => {
        const pct = (f.count / max) * 100;
        const color = STAGE_COLOR[f.stage] ?? "var(--accent)";
        return (
          <div key={f.stage}>
            <div className="between" style={{ marginBottom: 5 }}>
              <span style={{ fontSize: 13, textTransform: "capitalize", color: "var(--text-2)" }}>{f.stage}</span>
              <span className="tnum" style={{ fontSize: 13, fontWeight: 650 }}>{f.count}</span>
            </div>
            <div style={{ height: 10, borderRadius: 999, background: "var(--surface-3)", overflow: "hidden" }}>
              <div
                style={{
                  width: `${Math.max(pct, 3)}%`, height: "100%", borderRadius: 999,
                  background: color, transition: "width .5s cubic-bezier(.4,0,.2,1)",
                }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function ChannelStrip({ channels }: { channels: Analytics["channels"] }) {
  const top = channels.slice(0, 8);
  return (
    <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(130px, 1fr))", gap: 10 }}>
      {top.map((c) => (
        <div key={c.key} className="between card card-pad" style={{ background: "var(--surface-2)", padding: "11px 13px" }}>
          <div>
            <div style={{ fontSize: 13, fontWeight: 600 }}>{c.name}</div>
            <div className="dim tnum" style={{ fontSize: 12 }}>
              {c.metric > 0 ? c.metric.toLocaleString() : "—"}
            </div>
          </div>
          <span className={`dot ${c.mode === "live" ? "dot-live" : "dot-mock"}`} />
        </div>
      ))}
    </div>
  );
}
