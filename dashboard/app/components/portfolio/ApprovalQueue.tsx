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
import { BizMark } from "./bits";
import { PostPreview } from "./PostPreview";
import { IconCheck, IconX, IconInbox, IconRefresh, IconClock } from "../icons";
import {
  BUSINESS_BY_SLUG, KIND_META, timeAgoShort,
  type Approval, type BusinessSlug,
} from "../../lib/businesses";

/** Vendor keys read as product names to the owner: "meta" is his Facebook Page. */
const CHANNEL_LABELS: Record<string, string> = {
  meta: "Facebook", instagram: "Instagram", tiktok: "TikTok", youtube: "YouTube", wordpress: "website",
};
const channelLabel = (channel: string): string => CHANNEL_LABELS[channel] ?? channel;

/**
 * A scheduled time, written the way the owner picked it: on their own clock.
 * The server stores UTC; this is the one place it becomes "Fri 26 Sep at 08:00".
 */
function scheduleLabel(iso: string): string {
  const at = new Date(iso);
  const time = at.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  if (at.toDateString() === new Date().toDateString()) return `today at ${time}`;
  const day = at.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
  return `${day} at ${time}`;
}

/** <input type="datetime-local"> wants local wall-clock, not an ISO instant. */
function toLocalInput(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Tomorrow at 08:00 — a sensible first offer for a post nobody has timed yet. */
function defaultSlot(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(8, 0, 0, 0);
  return toLocalInput(d);
}

type Decision = "approved" | "rejected";

/** What the row is doing right now, beyond what the server last told us. */
type RowState =
  | { kind: "idle" }
  | { kind: "sending"; decision: Decision }
  | { kind: "error"; message: string };

function Stars({ rating }: { rating: number }) {
  return (
    <span aria-label={`${rating} of 5 stars`} style={{ fontSize: 12, letterSpacing: 0.5 }}>
      <span style={{ color: rating <= 2 ? "var(--neg)" : "var(--amber)" }}>{"★".repeat(rating)}</span>
      <span className="muted" style={{ opacity: .5 }}>{"★".repeat(5 - rating)}</span>
    </span>
  );
}

const SETTLED_LABEL: Record<string, { text: string; badge: string }> = {
  approved: { text: "Approved", badge: "b-green" },
  rejected: { text: "Rejected", badge: "b-grey" },
  published: { text: "Published", badge: "b-green" },
  failed: { text: "Failed", badge: "b-red" },
};

function Row({
  item, state, onDecide, onRetry, onUnschedule,
}: {
  item: Approval; state: RowState;
  onDecide: (id: string, d: Decision, scheduledFor?: string) => void;
  onRetry: (id: string) => void;
  onUnschedule: (id: string) => void;
}) {
  const business = BUSINESS_BY_SLUG[item.business];
  const kind = KIND_META[item.kind];
  const status = item.status ?? "pending";
  const settled = SETTLED_LABEL[status];
  const sending = state.kind === "sending";
  const isPost = item.kind === "social_post";
  const [slot, setSlot] = useState<string>(defaultSlot());
  const [picking, setPicking] = useState(false);
  const hasPreview = isPost && (!!item.body || (item.media?.length ?? 0) > 0);

  return (
    <article
      className="q-item"
      // A settled row fades, but a failed one must not — it still needs you.
      // 0.8 keeps settled text above 4.5:1; the status badge already says it's done.
      style={{ opacity: settled && status !== "failed" ? 0.8 : 1 }}
    >
      <div className="q-meta">
        <span className="q-biz" style={{ color: `var(${business.accent})` }}>
          <BizMark business={business} size={22} />
          {business.short}
        </span>
        <span className={`badge ${kind.badge}`}>{kind.label}</span>
        <span className="muted" style={{ fontSize: 12 }}>{channelLabel(item.channel)}</span>
        {item.rating !== undefined && <Stars rating={item.rating} />}
        {item.urgent && status === "pending" && <span className="badge b-red">Needs you first</span>}
        <span className="muted tnum" style={{ fontSize: 12, marginLeft: "auto" }} title={new Date(item.createdAt).toLocaleString()}>
          {timeAgoShort(item.createdAt)} ago
        </span>
      </div>

      <div className="q-title">{item.title}</div>
      {hasPreview ? (
        <PostPreview item={item} business={business} open={status === "pending" || status === "failed"} />
      ) : (
        <div className="dim" style={{ fontSize: 13, lineHeight: 1.5, marginTop: 4 }}>{item.excerpt}</div>
      )}

      {/* The reason a publish failed, or why an item came back to the queue.
          Surfaced on the row itself — a failure you have to go hunting for is
          a failure you will not find. */}
      {item.failureReason && (
        <div className="badge b-red" style={{ marginTop: 12, whiteSpace: "normal", borderRadius: 10, padding: "8px 11px", fontWeight: 500, fontSize: 12.5 }}>
          {status === "pending" ? "Returned to queue: " : "Failed: "}{item.failureReason}
        </div>
      )}

      {state.kind === "error" && (
        <div style={{ fontSize: 12.5, marginTop: 10, color: "var(--neg)" }} role="alert">
          {state.message} — nothing was saved. Try again.
        </div>
      )}

      <div className="q-actions">
        {status === "approved" && item.scheduledFor ? (
          <>
            <span className="badge b-amber" style={{ fontSize: 12.5, padding: "4px 11px" }}>
              Scheduled {scheduleLabel(item.scheduledFor)}
            </span>
            <button className="btn btn-lg" disabled={sending} onClick={() => onUnschedule(item.id)}>
              {sending
                ? <><IconRefresh width={16} height={16} className="spin" /> Cancelling…</>
                : <>Cancel schedule</>}
            </button>
            <span className="hint">
              It goes out on its own. Cancelling returns it to the queue for a fresh decision.
            </span>
          </>
        ) : status === "failed" ? (
          <>
            <span className={`badge ${settled?.badge ?? "b-red"}`} style={{ fontSize: 12.5, padding: "4px 11px" }}>failed</span>
            <button className="btn btn-lg" disabled={sending} onClick={() => onRetry(item.id)}>
              {state.kind === "sending"
                ? <><IconRefresh width={16} height={16} className="spin" /> Trying again…</>
                : <><IconRefresh width={16} height={16} /> Try again</>}
            </button>
            <span className="hint">Checks {channelLabel(item.channel)} first, so it cannot post twice.</span>
          </>
        ) : settled ? (
          <span className={`badge ${settled.badge}`} style={{ fontSize: 12.5, padding: "4px 11px" }}>{settled.text}</span>
        ) : (
          <>
            <button
              className="btn btn-primary btn-lg"
              disabled={sending}
              onClick={() => onDecide(item.id, "approved")}
            >
              {state.kind === "sending" && state.decision === "approved"
                ? <><IconRefresh width={16} height={16} className="spin" /> {isPost ? "Posting…" : "Approving…"}</>
                : <><IconCheck width={17} height={17} /> {isPost ? "Approve & post" : "Approve"}</>}
            </button>
            <button
              className="btn btn-lg btn-danger"
              disabled={sending}
              onClick={() => onDecide(item.id, "rejected")}
            >
              {state.kind === "sending" && state.decision === "rejected"
                ? <><IconRefresh width={16} height={16} className="spin" /> Rejecting…</>
                : <><IconX width={16} height={16} /> Reject</>}
            </button>
            {isPost && !picking && (
              <button className="btn btn-lg" disabled={sending} onClick={() => setPicking(true)}>
                <IconClock width={16} height={16} /> Schedule…
              </button>
            )}
            {isPost && picking && (
              <span className="q-schedule">
                <input
                  type="datetime-local"
                  className="input"
                  value={slot}
                  min={toLocalInput(new Date(Date.now() + 120_000))}
                  onChange={(e) => setSlot(e.target.value)}
                  aria-label="When this post should go out"
                />
                <button
                  className="btn btn-primary btn-lg"
                  disabled={sending || !slot}
                  onClick={() => onDecide(item.id, "approved", new Date(slot).toISOString())}
                >
                  {sending ? "…" : "Schedule it"}
                </button>
                <button className="btn btn-lg" disabled={sending} onClick={() => setPicking(false)}>
                  Cancel
                </button>
              </span>
            )}
            {isPost && (
              <span className="hint">
                {picking
                  ? "Approved now, published at that time — you do not need to be here."
                  : `Goes live on ${business.name}’s ${channelLabel(item.channel)} page the moment you approve.`}
              </span>
            )}
          </>
        )}
      </div>
    </article>
  );
}

export function ApprovalQueue({
  approvals, scope, onDecide, onRetry, onUnschedule, loading, error,
}: {
  approvals: readonly Approval[];
  scope: BusinessSlug | "all";
  /** Resolves once the server has recorded the decision. Rejects on failure. */
  onDecide: (item: Approval, decision: Decision, scheduledFor?: string) => Promise<void>;
  /** Resolves once the server has re-attempted the publish. Rejects on failure. */
  onRetry: (item: Approval) => Promise<void>;
  /** Resolves once the server has called off the schedule. Rejects on failure. */
  onUnschedule: (item: Approval) => Promise<void>;
  loading?: boolean;
  error?: string | null;
}) {
  const [states, setStates] = useState<Record<string, RowState>>({});

  const setState = (id: string, next: RowState) =>
    // Immutable update — never mutate the previous state object.
    setStates((prev) => ({ ...prev, [id]: next }));

  const decide = async (id: string, decision: Decision, scheduledFor?: string) => {
    const item = approvals.find((a) => a.id === id);
    if (!item) return;
    // Approving a social post reaches a live Page — now, or at the chosen time.
    if (decision === "approved" && item.kind === "social_post") {
      const where = `${BUSINESS_BY_SLUG[item.business].name} on ${channelLabel(item.channel)}`;
      const question = scheduledFor
        ? `Schedule this post to ${where} for ${scheduleLabel(scheduledFor)}?`
        : `Publish this post to ${where} now?`;
      if (!window.confirm(question)) return;
    }

    setState(id, { kind: "sending", decision });
    try {
      await onDecide(item, decision, scheduledFor);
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

  const unscheduleRow = async (id: string) => {
    const item = approvals.find((a) => a.id === id);
    if (!item) return;

    setState(id, { kind: "sending", decision: "rejected" });
    try {
      await onUnschedule(item);
      setState(id, { kind: "idle" });
    } catch (err) {
      setState(id, { kind: "error", message: err instanceof Error ? err.message : "could not cancel" });
    }
  };

  const retryRow = async (id: string) => {
    const item = approvals.find((a) => a.id === id);
    if (!item) return;

    setState(id, { kind: "sending", decision: "approved" });
    try {
      await onRetry(item);
      setState(id, { kind: "idle" });
    } catch (err) {
      setState(id, {
        kind: "error",
        message: err instanceof Error ? err.message : "could not retry",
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
  // The queue is for what still needs you: pending, failed, or approved but not yet out.
  // Everything already decided goes to a collapsed history so it can't bury the work.
  const needsAttention = (a: Approval) => {
    const s = a.status ?? "pending";
    if (s === "pending" || s === "failed") return true;
    return s === "approved" && !!a.scheduledFor && Date.parse(a.scheduledFor) > Date.now();
  };
  const active = visible.filter(needsAttention);
  const history = visible.filter((a) => !needsAttention(a));
  // Social posts publish the moment they are approved, each on its own date,
  // so they are never swept up in a bulk approval.
  const bulkApprovable = pending.filter((a) => a.kind !== "social_post");

  /**
   * Approve everything visible, one call each, sequentially.
   *
   * Deliberately not fired in parallel: twenty concurrent publishes is how you
   * discover a vendor rate limit, and the failures would arrive interleaved and
   * unattributable. One at a time is slower and legible.
   */
  const approveAll = async () => {
    for (const item of bulkApprovable) {
      // eslint-disable-next-line no-await-in-loop
      await decide(item.id, "approved");
    }
  };

  const body = () => {
    if (error) {
      return (
        <Empty
          icon={<IconRefresh width={20} height={20} />}
          title="Could not load the queue"
          message={`${error}. The backend may not be running — start it with \`cd server && npm run dev\`.`}
        />
      );
    }
    if (loading && visible.length === 0) {
      return (
        <div className="grid" style={{ gap: 14, padding: "6px 0" }} aria-busy="true" aria-label="Loading the queue">
          <div className="skeleton" style={{ height: 22, width: "40%" }} />
          <div className="skeleton" style={{ height: 280 }} />
          <div className="skeleton" style={{ height: 40, width: 260 }} />
        </div>
      );
    }
    if (visible.length === 0) {
      return (
        <Empty
          icon={<IconCheck width={22} height={22} />}
          title="Nothing waiting"
          message="Next drafts generate at 06:00. You are clear."
        />
      );
    }
    const renderRow = (item: Approval) => (
      <Row
        key={item.id}
        item={item}
        state={states[item.id] ?? { kind: "idle" }}
        onDecide={decide}
        onRetry={retryRow}
        onUnschedule={unscheduleRow}
      />
    );
    return (
      <div>
        {active.map(renderRow)}
        {active.length === 0 && (
          <div className="muted" style={{ fontSize: 13, padding: "8px 4px 14px" }}>
            Queue clear. Approved social posts were published when you approved them.
          </div>
        )}
        {history.length > 0 && (
          <details className="q-history">
            <summary>Recent decisions <span className="tnum">({history.length})</span></summary>
            {history.map(renderRow)}
          </details>
        )}
      </div>
    );
  };

  return (
    <Panel
      title={
        <span className="row" style={{ gap: 10 }}>
          <span className="kpi-icon" style={{ ["--kpi-accent" as string]: "var(--amber)" }} aria-hidden>
            <IconInbox width={16} height={16} />
          </span>
          Waiting for you
          {pending.length > 0 && <span className="count-pill" style={{ fontSize: 12 }}>{pending.length}</span>}
        </span>
      }
      right={
        <div className="row" style={{ gap: 10 }}>
          <span className="muted tnum" style={{ fontSize: 12.5 }}>
            {loading && visible.length === 0 ? "Loading…" : `${pending.length} pending`}
          </span>
          {bulkApprovable.length > 1 && (
            <button className="btn" style={{ height: 32, paddingInline: 12, fontSize: 12.5 }} onClick={approveAll}>
              <IconCheck width={14} height={14} /> Approve all {scope !== "all" ? "" : "visible"}
            </button>
          )}
        </div>
      }
    >
      {body()}
    </Panel>
  );
}
