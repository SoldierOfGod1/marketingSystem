/**
 * The approval queue, scoped to a business.
 *
 * Everything the AI produces lands here as `pending` and moves only through the
 * transitions below. The orchestrator does not publish directly; it publishes
 * what this table says is approved. That coupling is the entire autonomy model.
 *
 *   pending   → approved | rejected      owner decides
 *   approved  → published                publish succeeded; external_ref set
 *   approved  → failed                   publish failed; failure_reason set
 *   approved  → pending                  recoverable rejection; back to queue
 *   failed    → approved                 requeued once the cause is fixed
 *   rejected, published                  terminal
 *
 * Every transition is a single UPDATE whose WHERE clause names both the tenant
 * and the expected current status. That placement is deliberate and load-
 * bearing: read-then-write in application code would let two approve taps —
 * or a human and a retrying worker — both observe `pending` and both proceed.
 * Postgres serialises the row, so exactly one UPDATE matches and the loser gets
 * `changed: false` rather than a duplicate publish.
 */
import { nanoid } from "nanoid";
import { query, queryOne } from "../pg.js";
import { iso, isoRequired } from "../rows.js";
import type {
  Approval, ApprovalKind, ApprovalStatus, TransitionResult,
} from "../../types.js";

interface ApprovalRow {
  id: string;
  kind: ApprovalKind;
  channel: string;
  payload: Record<string, unknown>;
  status: ApprovalStatus;
  urgent: boolean;
  failure_reason: string | null;
  created_at: Date;
  decided_at: Date | null;
  decided_by: string | null;
  published_at: Date | null;
  external_ref: string | null;
  scheduled_for: Date | null;
}

function toApproval(row: ApprovalRow): Approval {
  return {
    id: row.id,
    kind: row.kind,
    channel: row.channel,
    payload: row.payload,
    status: row.status,
    urgent: row.urgent,
    failureReason: row.failure_reason,
    createdAt: isoRequired(row.created_at),
    decidedAt: iso(row.decided_at),
    decidedBy: row.decided_by,
    publishedAt: iso(row.published_at),
    externalRef: row.external_ref,
    scheduledFor: iso(row.scheduled_for),
  };
}

const COLUMNS =
  "id, kind, channel, payload, status, urgent, failure_reason, " +
  "created_at, decided_at, decided_by, published_at, external_ref, scheduled_for";

/**
 * A fire sorts above age; everything else is newest-first. Reaching for an
 * angry customer's reply should not require scrolling past a week of scheduled
 * posts.
 */
const QUEUE_ORDER = "ORDER BY urgent DESC, created_at DESC, id DESC";

export interface ApprovalInput {
  kind: ApprovalKind;
  channel: string;
  payload: Record<string, unknown>;
  urgent?: boolean;
}

export interface ListOptions {
  status?: ApprovalStatus;
  limit?: number;
  offset?: number;
}

/**
 * Runs one guarded transition.
 *
 * Returns `null` when no such approval exists for this business — which covers
 * both a bad id and another tenant's id, deliberately indistinguishable so the
 * API cannot be used to probe for the existence of other businesses' rows.
 *
 * Returns `changed: false` when the row exists but was not in `from` status.
 * That is not an error: it is a second tap, or a retry that already succeeded.
 */
async function transition(
  businessId: string,
  id: string,
  from: readonly ApprovalStatus[],
  set: string,
  params: readonly unknown[],
): Promise<TransitionResult | null> {
  const placeholders = from.map((_, i) => `$${params.length + 3 + i}`).join(", ");

  const updated = await queryOne<ApprovalRow>(
    `UPDATE approvals SET ${set}
      WHERE business_id = $1 AND id = $2 AND status IN (${placeholders})
      RETURNING ${COLUMNS}`,
    [businessId, id, ...params, ...from],
  );
  if (updated) return { approval: toApproval(updated), changed: true };

  // No row updated: either it does not exist for this tenant, or it was in a
  // status the transition does not accept. Only the second gets a result.
  const current = await queryOne<ApprovalRow>(
    `SELECT ${COLUMNS} FROM approvals WHERE business_id = $1 AND id = $2`,
    [businessId, id],
  );
  return current ? { approval: toApproval(current), changed: false } : null;
}

export const approvals = {
  async list(businessId: string, opts: ListOptions = {}): Promise<Approval[]> {
    // A limit of undefined must mean "no limit" rather than "limit 0", so the
    // clause is omitted entirely instead of being passed a sentinel.
    const filters = ["business_id = $1"];
    const params: unknown[] = [businessId];

    if (opts.status) {
      params.push(opts.status);
      filters.push(`status = $${params.length}`);
    }

    let sql = `SELECT ${COLUMNS} FROM approvals WHERE ${filters.join(" AND ")} ${QUEUE_ORDER}`;
    if (opts.limit !== undefined) {
      params.push(opts.limit);
      sql += ` LIMIT $${params.length}`;
    }
    if (opts.offset !== undefined) {
      params.push(opts.offset);
      sql += ` OFFSET $${params.length}`;
    }

    const rows = await query<ApprovalRow>(sql, params);
    return rows.map(toApproval);
  },

  async get(businessId: string, id: string): Promise<Approval | null> {
    const row = await queryOne<ApprovalRow>(
      `SELECT ${COLUMNS} FROM approvals WHERE business_id = $1 AND id = $2`,
      [businessId, id],
    );
    return row ? toApproval(row) : null;
  },

  async add(businessId: string, input: ApprovalInput): Promise<Approval> {
    const row = await queryOne<ApprovalRow>(
      `INSERT INTO approvals (id, business_id, kind, channel, payload, urgent)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING ${COLUMNS}`,
      [nanoid(), businessId, input.kind, input.channel, input.payload, input.urgent ?? false],
    );
    if (!row) throw new Error("approval insert returned no row");
    return toApproval(row);
  },

  /**
   * The owner's tap. Only a pending item can be decided, so approving twice —
   * or rejecting something already approved — leaves the first decision and its
   * timestamp intact rather than rewriting the audit trail.
   */
  decide(
    businessId: string,
    id: string,
    decision: "approved" | "rejected",
    decidedBy: string,
    /** When it should go out. Omitted means now, on this tap. */
    scheduledFor?: string | null,
  ): Promise<TransitionResult | null> {
    return transition(
      businessId, id, ["pending"],
      "status = $3, decided_at = now(), decided_by = $4, scheduled_for = $5",
      [decision, decidedBy, decision === "approved" && scheduledFor ? new Date(scheduledFor) : null],
    );
  },

  /**
   * Scheduled posts whose time has arrived, oldest first, across every
   * business. Read-only — the scheduler claims with `claimDue`.
   *
   * Like pendingCounts, this is the one place without a businessId, and safe on
   * the same narrow terms: it returns ids only, never row content.
   */
  async due(limit = 20): Promise<Array<{ id: string; businessId: string }>> {
    const rows = await query<{ id: string; business_id: string }>(
      `SELECT id, business_id FROM approvals
        WHERE status = 'approved' AND scheduled_for IS NOT NULL AND scheduled_for <= now()
        ORDER BY scheduled_for ASC, id ASC
        LIMIT $1`,
      [limit],
    );
    return rows.map((r) => ({ id: r.id, businessId: r.business_id }));
  },

  /**
   * Take ownership of the due posts in one statement.
   *
   * Clearing scheduled_for is the claim: a second tick running at the same
   * moment sees nothing to do, so a post cannot go out twice. The row stays
   * `approved`, which is what publishApproval requires.
   */
  async claimDue(limit = 20): Promise<Array<{ id: string; businessId: string }>> {
    const rows = await query<{ id: string; business_id: string }>(
      `UPDATE approvals SET scheduled_for = NULL
        WHERE id IN (
          SELECT id FROM approvals
           WHERE status = 'approved' AND scheduled_for IS NOT NULL AND scheduled_for <= now()
           ORDER BY scheduled_for ASC, id ASC
           LIMIT $1
           FOR UPDATE SKIP LOCKED
        )
        RETURNING id, business_id`,
      [limit],
    );
    return rows.map((r) => ({ id: r.id, businessId: r.business_id }));
  },

  /**
   * Call off a schedule. Back to pending with the decision cleared: what the
   * owner approved is not what would now go out, so it needs a fresh tap.
   */
  unschedule(businessId: string, id: string): Promise<TransitionResult | null> {
    return transition(
      businessId, id, ["approved"],
      "status = 'pending', scheduled_for = NULL, decided_at = NULL, decided_by = NULL",
      [],
    );
  },

  /**
   * Publish succeeded. `external_ref` is never overwritten by a second call,
   * because rollback must target the artifact that actually went out.
   */
  markPublished(businessId: string, id: string, externalRef: string): Promise<TransitionResult | null> {
    return transition(
      businessId, id, ["approved"],
      "status = 'published', published_at = now(), external_ref = $3, failure_reason = NULL, scheduled_for = NULL",
      [externalRef],
    );
  },

  /** Publish failed. Stays visible with the reason attached; never dropped. */
  markFailed(businessId: string, id: string, reason: string): Promise<TransitionResult | null> {
    return transition(businessId, id, ["approved"], "status = 'failed', failure_reason = $3", [reason]);
  },

  /**
   * Retry a failed publish. Clears the stale reason — leaving it would keep
   * alarming the owner about a problem that has been fixed.
   */
  requeue(businessId: string, id: string): Promise<TransitionResult | null> {
    return transition(businessId, id, ["failed"], "status = 'approved', failure_reason = NULL", []);
  },

  /**
   * Send an approved item back to the queue with a reason — the media was
   * rejected, the copy needs a change. The decision is cleared: it needs a
   * fresh tap, since what the owner approved is not what would now publish.
   */
  revertToPending(businessId: string, id: string, reason: string): Promise<TransitionResult | null> {
    return transition(
      businessId, id, ["approved"],
      "status = 'pending', failure_reason = $3, decided_at = NULL, decided_by = NULL",
      [reason],
    );
  },

  /**
   * Pending counts for every business at once — what the portfolio header's
   * per-business badges need.
   *
   * This is the one method here without a businessId, and it is safe on narrow
   * terms: it returns counts keyed by id and no row content whatsoever, so
   * nothing of one tenant's data can surface in another's view. Anything that
   * returns actual approvals stays scoped.
   */
  async pendingCounts(): Promise<Record<string, number>> {
    const rows = await query<{ business_id: string; count: string }>(
      `SELECT business_id, COUNT(*)::text AS count
         FROM approvals WHERE status = 'pending'
        GROUP BY business_id`,
    );
    return Object.fromEntries(rows.map((r) => [r.business_id, Number(r.count)]));
  },
};
