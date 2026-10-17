// src/domain/evidence.ts
import { randomUUID } from "node:crypto";
import { db, sql } from "../db/client";
import { sqlState } from "../db/errors";
import { ClaimError, isVerifiableClaim, VERIFIABLE_CLAIMS } from "./resilience";

export class EvidenceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EvidenceError";
  }
}

type IdRow = { id: string };

export async function submitEvidence(input: {
  propertyId: string;
  claim: string;
  fileKey: string;
  note?: string;
}): Promise<{ evidenceId: string }> {
  if (!isVerifiableClaim(input.claim)) {
    if (input.claim === "backup_power_hours") {
      throw new ClaimError(
        `backup_power_hours cannot be verified from evidence. A photograph proves an inverter ` +
          `exists, not how long it lasts.`,
      );
    }
    throw new ClaimError(
      `unknown claim "${input.claim}". Claims that can be verified: ${VERIFIABLE_CLAIMS.join(", ")}.`,
    );
  }
  if (input.fileKey.trim() === "") {
    throw new EvidenceError("fileKey must not be blank");
  }

  const evidenceId = randomUUID();
  try {
    await db.execute(sql`
      INSERT INTO property_evidence (id, property_id, claim, file_key, note, status)
      VALUES (${evidenceId}, ${input.propertyId}, ${input.claim}, ${input.fileKey.trim()},
              ${input.note ?? null}, 'pending')`);
  } catch (err) {
    // 23503 is foreign_key_violation: no such property.
    if (sqlState(err) === "23503") {
      throw new EvidenceError(`no such property: ${input.propertyId}`);
    }
    throw err;
  }
  return { evidenceId };
}

/**
 * Only a pending row may be reviewed. Approving an already-reviewed row would
 * move reviewed_at forward and so resurrect a verification that had gone stale,
 * with no new proof — the cheapest way to farm a badge. The guard is in the
 * WHERE clause rather than a prior SELECT, so two concurrent reviews cannot
 * both win.
 */
export async function approveEvidence(evidenceId: string, reviewedBy: string): Promise<void> {
  const rows = (await db.execute(sql`
    UPDATE property_evidence
       SET status='approved', reviewed_at=now(), reviewed_by=${reviewedBy}
     WHERE id=${evidenceId} AND status='pending'
    RETURNING id`)) as unknown as IdRow[];
  if (rows.length === 0) throw new EvidenceError(alreadyReviewed(evidenceId));
}

export async function rejectEvidence(
  evidenceId: string,
  reviewedBy: string,
  reason: string,
): Promise<void> {
  if (reason.trim() === "") {
    throw new EvidenceError("a rejection must give a reason the host can act on");
  }
  const rows = (await db.execute(sql`
    UPDATE property_evidence
       SET status='rejected', reviewed_at=now(), reviewed_by=${reviewedBy},
           reject_reason=${reason.trim()}
     WHERE id=${evidenceId} AND status='pending'
    RETURNING id`)) as unknown as IdRow[];
  if (rows.length === 0) throw new EvidenceError(alreadyReviewed(evidenceId));
}

function alreadyReviewed(evidenceId: string): string {
  return `evidence ${evidenceId} is not pending: it does not exist, or it has already been reviewed`;
}
