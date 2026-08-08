"use client";
/**
 * The one panel that requires you. Everything the AI produced sits here until
 * you tap it. Urgent items (low-star reviews) sort to the top regardless of age
 * — an angry customer is a fire, a scheduled post is not.
 *
 * Decisions are network calls now, not local state, so this component has to be
 * honest about three things a mock never had to be: that a tap is in flight,
 * that a tap can fail, and that the server may disagree because the item was
 * already decided somewhere else.
 */
import { useState } from "react";
import { Panel, Empty } from "../primitives";
import {
  BUSINESS_BY_SLUG, KIND_META, timeAgoShort,
  type Approval, type BusinessSlug,
} from "../../lib/businesses";

type Decision = "approved" | "rejected";

/** What the row is doing right now, beyond what the server last told us. */
type RowState =
  | { kind: "idle" }
  | { kind: "sending"; decision: Decision }
  | { kind: "error"; message: string };

function Stars({ rating }: { rating: number }) {
  return (
    <span aria-label={`${rating} of 5 stars`} style={{ fontSize: 11.5, letterSpacing: 0.5 }}>
      <span style={{ color: rating <= 2 ? "var(--neg)" : "var(--amber)" }}>{"★".repeat(rating)}</span>
      <span className="muted">{"★".repeat(5 - rating)}</span>
    </span>
  );
}

const SETTLED_LABEL: Record<string, { text: string; badge: string }> = {
  approved: { text: "approved", badge: "b-green" },
  rejected: { text: "rejected", badge: "b-grey" },
  published: { text: "published", badge: "b-green" },
  failed: { text: "failed", badge: "b-red" },
};

function Row({
  item, state, onDecide,
}: {
  item: Approval; state: RowState; onDecide: (id: string, d: Decision) => void;
}) {
  const business = BUSINESS_BY_SLUG[item.business];
  const kind = KIND_META[item.kind];
  const status = item.status ?? "pending";
  const settled = SETTLED_LABEL[status];
  const sending = state.kind === "sending";

  return (
    <div
      className="tr-hover"
      style={{
        display: "grid", gridTemplateColumns: "3px 1fr auto", gap: 14,
        padding: "13px 14px 13px 0", borderRadius: 11,
        borderBottom: "1px solid var(--border)",
        // A settled row fades, but a failed one must not — it still needs you.
        opacity: settled && status !== "failed" ? 0.45 : 1,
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
          {item.urgent && status === "pending" && <span className="badge b-red">needs you first</span>}
          <span className="muted tnum" style={{ fontSize: 11.5, marginLeft: "auto" }}>{timeAgoShort(item.createdAt)}</span>
        </div>

        <div style={{ fontSize: 13.5, fontWeight: 600, lineHeight: 1.35, marginBottom: 3 }}>{item.title}</div>
        <div className="muted" style={{ fontSize: 12.5, lineHeight: 1.45 }}>{item.excerpt}</div>

        {/* The reason a publish failed, or why an item came back to the queue.
            Surfaced on the row itself — a failure you have to go hunting for is
            a failure you will not find. */}
        {item.failureReason && (
          <div style={{ fontSize: 12, marginTop: 6, color: "var(--neg)" }}>
            {status === "pending" ? "Returned to queue: " : "Failed: "}{item.failureReason}
          </div>
        )}

        {state.kind === "error" && (
          <div style={{ fontSize: 12, marginTop: 6, color: "var(--neg)" }} role="alert">
            {state.message} — nothing was saved. Try again.
          </div>
        )}
      </div>

      <div className="row" style={{ gap: 7, alignSelf: "center" }}>
        {settled ? (
          <span className={`badge ${settled.badge}`}>{settled.text}</span>
        ) : (
          <>
            <button
              className="btn"
              style={{ height: 32, paddingInline: 12 }}
              disabled={sending}
              onClick={() => onDecide(item.id, "rejected")}
            >
              {state.kind === "sending" && state.decision === "rejected" ? "…" : "Reject"}
            </button>
            <button
              className="btn btn-primary"
              style={{ height: 32, paddingInline: 14 }}
              disabled={sending}
              onClick={() => onDecide(item.id, "approved")}
            >
              {state.kind === "sending" && state.decision === "approved" ? "…" : "Approve"}
            </button>
          </>
        )}
      </div>
    </div>
  );
}

export function ApprovalQueue({
  approvals, scope, onDecide, loading, error,
}: {
  approvals: readonly Approval[];
  scope: BusinessSlug | "all";
  /** Resolves once the server has recorded the decision. Rejects on failure. */
  onDecide: (item: Approval, decision: Decision) => Promise<void>;
  loading?: boolean;
  error?: string | null;
}) {
  const [states, setStates] = useState<Record<string, RowState>>({});

  const setState = (id: string, next: RowState) =>
    // Immutable update — never mutate the previous state object.
    setStates((prev) => ({ ...prev, [id]: next }));

  const decide = async (id: string, decision: Decision) => {
    const item = approvals.find((a) => a.id === id);
    if (!item) return;

    setState(id, { kind: "sending", decision });
    try {
      await onDecide(item, decision);
      // The parent refetches, so the row's new status arrives as data rather
      // than being guessed at here.
      setState(id, { kind: "idle" });
    } catch (err) {
      setState(id, {
        kind: "error",
        message: err instanceof Error ? err.message : "could not save",
      });
    }
  };

  const visible = approvals
    .filter((a) => scope === "all" || a.business === scope)
    .slice()
    .sort((a, b) => {
      if (!!b.urgent !== !!a.urgent) return b.urgent ? 1 : -1;
      return Date.parse(b.createdAt) - Date.parse(a.createdAt);
    });

  const pending = visible.filter((a) => (a.status ?? "pending") === "pending");

  /**
   * Approve everything visible, one call each, sequentially.
   *
   * Deliberately not fired in parallel: twenty concurrent publishes is how you
   * discover a vendor rate limit, and the failures would arrive interleaved and
   * unattributable. One at a time is slower and legible.
   */
  const approveAll = async () => {
    for (const item of pending) {
      // eslint-disable-next-line no-await-in-loop
      await decide(item.id, "approved");
    }
  };

  const body = () => {
    if (error) {
      return (
        <Empty
          icon="⚠"
          title="Could not load the queue"
          message={`${error}. The backend may not be running — start it with \`cd server && npm run dev\`.`}
        />
      );
    }
    if (loading && visible.length === 0) {
      return <Empty icon="◴" title="Loading" message="Fetching what is waiting for you." />;
    }
    if (visible.length === 0) {
      return (
        <Empty
          icon="✓"
          title="Nothing waiting"
          message="Next drafts generate at 06:00. You are clear."
        />
      );
    }
    return (
      <div>
        {visible.map((item) => (
          <Row
            key={item.id}
            item={item}
            state={states[item.id] ?? { kind: "idle" }}
            onDecide={decide}
          />
        ))}
        {pending.length === 0 && (
          <div className="muted" style={{ fontSize: 12.5, padding: "14px 4px 2px", textAlign: "center" }}>
            Queue clear. Approved items publish on their scheduled slot.
          </div>
        )}
      </div>
    );
  };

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
      {body()}
    </Panel>
  );
}
