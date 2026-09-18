/**
 * CRM Database — Postgres-backed, multi-tenant.
 *
 * A thin façade over the per-entity repositories in ./repos. It exists so
 * callers keep depending on one `db` object rather than six imports.
 *
 * Every method takes `businessId` first, with no default. That is the whole
 * point: an unscoped read is a compile error, not a silent cross-tenant leak.
 */
import { businesses } from "./repos/businesses.js";
import { contacts, type ContactInput } from "./repos/contacts.js";
import { reviews, type ReviewInput } from "./repos/reviews.js";
import { drafts, type DraftInput } from "./repos/drafts.js";
import { campaigns, type CampaignInput } from "./repos/campaigns.js";
import { events } from "./repos/events.js";
import { approvals, type ApprovalInput, type ListOptions } from "./repos/approvals.js";
import { metrics, type MetricPoint, type MetricSource, type StoredMetric } from "./repos/metrics.js";
import type {
  Approval, Campaign, Contact, ContentDraft, EventRecord, Review, TransitionResult,
} from "../types.js";

export const db = {
  /** Tenant root. Not business-scoped, for obvious reasons. */
  businesses,

  // ── Contacts ────────────────────────────────────────────────
  listContacts(businessId: string): Promise<Contact[]> {
    return contacts.list(businessId);
  },
  upsertContact(businessId: string, input: ContactInput): Promise<Contact> {
    return contacts.upsert(businessId, input);
  },

  // ── Reviews ─────────────────────────────────────────────────
  listReviews(businessId: string): Promise<Review[]> {
    return reviews.list(businessId);
  },
  addReview(businessId: string, input: ReviewInput): Promise<Review> {
    return reviews.add(businessId, input);
  },
  markReviewResponded(businessId: string, id: string): Promise<void> {
    return reviews.markResponded(businessId, id);
  },

  // ── Content drafts ──────────────────────────────────────────
  listDrafts(businessId: string): Promise<ContentDraft[]> {
    return drafts.list(businessId);
  },
  addDraft(businessId: string, input: DraftInput): Promise<ContentDraft> {
    return drafts.add(businessId, input);
  },

  // ── Campaigns ───────────────────────────────────────────────
  listCampaigns(businessId: string): Promise<Campaign[]> {
    return campaigns.list(businessId);
  },
  addCampaign(businessId: string, input: CampaignInput): Promise<Campaign> {
    return campaigns.add(businessId, input);
  },

  // ── Approvals (the autonomy gate) ───────────────────────────
  listApprovals(businessId: string, opts?: ListOptions): Promise<Approval[]> {
    return approvals.list(businessId, opts);
  },
  getApproval(businessId: string, id: string): Promise<Approval | null> {
    return approvals.get(businessId, id);
  },
  addApproval(businessId: string, input: ApprovalInput): Promise<Approval> {
    return approvals.add(businessId, input);
  },
  decideApproval(
    businessId: string,
    id: string,
    decision: "approved" | "rejected",
    decidedBy: string,
    scheduledFor?: string | null,
  ): Promise<TransitionResult | null> {
    return approvals.decide(businessId, id, decision, decidedBy, scheduledFor);
  },
  dueApprovals(limit?: number): Promise<Array<{ id: string; businessId: string }>> {
    return approvals.due(limit);
  },
  claimDueApprovals(limit?: number): Promise<Array<{ id: string; businessId: string }>> {
    return approvals.claimDue(limit);
  },
  unscheduleApproval(businessId: string, id: string): Promise<TransitionResult | null> {
    return approvals.unschedule(businessId, id);
  },
  markApprovalPublished(businessId: string, id: string, externalRef: string): Promise<TransitionResult | null> {
    return approvals.markPublished(businessId, id, externalRef);
  },
  markApprovalFailed(businessId: string, id: string, reason: string): Promise<TransitionResult | null> {
    return approvals.markFailed(businessId, id, reason);
  },
  requeueApproval(businessId: string, id: string): Promise<TransitionResult | null> {
    return approvals.requeue(businessId, id);
  },
  revertApprovalToPending(businessId: string, id: string, reason: string): Promise<TransitionResult | null> {
    return approvals.revertToPending(businessId, id, reason);
  },
  /** Counts only, keyed by business id — see the note on the repo method. */
  pendingApprovalCounts(): Promise<Record<string, number>> {
    return approvals.pendingCounts();
  },

  // ── Metrics (measurements, never invented) ──────────────────
  /**
   * Exposed as the repository rather than flattened into methods like the rest.
   *
   * Every other entity here has two or three operations; metrics has six reads
   * whose distinctions are load-bearing — `total` refuses money, `series` is
   * for charting, `latest` is for tiles — and flattening them would produce
   * `db.totalMetricByCurrency(...)` names that hide which rule applies.
   */
  metrics,

  recordMetrics(businessId: string, points: readonly MetricPoint[]): Promise<void> {
    return metrics.record(businessId, points);
  },
  latestMetric(businessId: string, source: MetricSource, metric: string): Promise<StoredMetric | null> {
    return metrics.latest(businessId, source, metric);
  },
  metricSeries(
    businessId: string, source: MetricSource, metric: string, since: string,
  ): Promise<StoredMetric[]> {
    return metrics.series(businessId, source, metric, since);
  },

  // ── Events (activity feed / analytics source) ───────────────
  logEvent(businessId: string, type: string, data: Record<string, unknown>): Promise<void> {
    return events.log(businessId, type, data);
  },
  listEvents(businessId: string, limit = 100): Promise<EventRecord[]> {
    return events.list(businessId, limit);
  },
};

export function dbBackend(): "postgres" {
  return "postgres";
}
