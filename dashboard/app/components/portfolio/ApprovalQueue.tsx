"use client";
/**
 * The one panel that requires you. Everything the AI produced sits here until you
 * tap it. Urgent items (low-star reviews) sort to the top regardless of age —
 * an angry customer is a fire, a scheduled post is not.
 */
import { useState } from "react";
import { Panel, Empty } from "../primitives";
import {
  BUSINESS_BY_SLUG, KIND_META, timeAgoShort,
  type Approval, type BusinessSlug,
} from "../../lib/businesses";

type Decision = "approved" | "rejected";

function Stars({ rating }: { rating: number }) {
  return (
    <span aria-label={`${rating} of 5 stars`} style={{ fontSize: 11.5, letterSpacing: 0.5 }}>
      <span style={{ color: rating <= 2 ? "var(--neg)" : "var(--amber)" }}>{"★".repeat(rating)}</span>
      <span className="muted">{"★".repeat(5 - rating)}</span>
    </span>
  );
}

function Row({
  item, decision, onDecide,
}: {
  item: Approval; decision?: Decision; onDecide: (id: string, d: Decision) => void;
}) {
  const business = BUSINESS_BY_SLUG[item.business];
  const kind = KIND_META[item.kind];
  const settled = decision !== undefined;

  return (
    <div
      className="tr-hover"
      style={{
        display: "grid", gridTemplateColumns: "3px 1fr auto", gap: 14,
        padding: "13px 14px 13px 0", borderRadius: 11,
        borderBottom: "1px solid var(--border)",
        opacity: settled ? 0.45 : 1,
        transition: "opacity .2s ease",
      }}
    >
      <span style={{ background: `var(${business.accent})`, borderRadius: 3 }} aria-hidden />

      <div style={{ minWidth: 0, paddingLeft: 11 }}>
        <div className="row" style={{ gap: 8, flexWrap: "wrap", marginBottom: 4 }}>
          <span style={{ fontWeight: 600, fontSize: 12, color: `var(${business.accent})` }}>{business.short}</span>
          <span className={`badge ${kind.badge}`}>{kind.label}</span>
          <span className="muted" style={{ fontSize: 11.5 }}>{item.channel}</span>
          {item.rating !== undefined && <Stars rating={item.rating} />}
          {item.urgent && <span className="badge b-red">needs you first</span>}
          <span className="muted tnum" style={{ fontSize: 11.5, marginLeft: "auto" }}>{timeAgoShort(item.createdAt)}</span>
        </div>

        <div style={{ fontSize: 13.5, fontWeight: 600, lineHeight: 1.35, marginBottom: 3 }}>{item.title}</div>
        <div className="muted" style={{ fontSize: 12.5, lineHeight: 1.45 }}>{item.excerpt}</div>
      </div>

      <div className="row" style={{ gap: 7, alignSelf: "center" }}>
        {settled ? (
          <span className={`badge ${decision === "approved" ? "b-green" : "b-grey"}`}>
            {decision === "approved" ? "approved" : "rejected"}
          </span>
        ) : (
          <>
            <button className="btn" style={{ height: 32, paddingInline: 12 }} onClick={() => onDecide(item.id, "rejected")}>
              Reject
            </button>
            <button className="btn btn-primary" style={{ height: 32, paddingInline: 14 }} onClick={() => onDecide(item.id, "approved")}>
              Approve
            </button>
          </>
        )}
      </div>
    </div>
  );
}

export function ApprovalQueue({
  approvals, scope,
}: {
  approvals: readonly Approval[]; scope: BusinessSlug | "all";
}) {
  const [decisions, setDecisions] = useState<Record<string, Decision>>({});

  const decide = (id: string, d: Decision) =>
    // Immutable update — never mutate the previous state object.
    setDecisions((prev) => (prev[id] ? prev : { ...prev, [id]: d }));

  const visible = approvals
    .filter((a) => scope === "all" || a.business === scope)
    .slice()
    .sort((a, b) => {
      if (!!b.urgent !== !!a.urgent) return b.urgent ? 1 : -1;
      return Date.parse(b.createdAt) - Date.parse(a.createdAt);
    });

  const pending = visible.filter((a) => !decisions[a.id]);

  const approveAll = () =>
    setDecisions((prev) => {
      const next = { ...prev };
      for (const a of pending) next[a.id] = "approved";
      return next;
    });

  return (
    <Panel
      title="Waiting for you"
      right={
        <div className="row" style={{ gap: 10 }}>
          <span className="muted tnum" style={{ fontSize: 12 }}>{pending.length} pending</span>
          {pending.length > 1 && (
            <button className="btn" style={{ height: 30, paddingInline: 11, fontSize: 12 }} onClick={approveAll}>
              Approve all {scope !== "all" ? "" : "visible"}
            </button>
          )}
        </div>
      }
    >
      {visible.length === 0 ? (
        <Empty
          icon="✓"
          title="Nothing waiting"
          message="Next drafts generate at 06:00. You are clear."
        />
      ) : (
        <div>
          {visible.map((item) => (
            <Row key={item.id} item={item} decision={decisions[item.id]} onDecide={decide} />
          ))}
          {pending.length === 0 && (
            <div className="muted" style={{ fontSize: 12.5, padding: "14px 4px 2px", textAlign: "center" }}>
              Queue clear. Approved items publish on their scheduled slot.
            </div>
          )}
        </div>
      )}
    </Panel>
  );
}
