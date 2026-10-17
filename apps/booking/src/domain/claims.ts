import { db, sql } from "../db/client";
import {
  assertCoherentBackupPower, freshnessCutoff, validateClaims, CLAIM_COLUMNS, ClaimError,
  type BackupPowerKind, type BackupPowerScope, type ResilienceClaims,
} from "./resilience";

export class PropertyNotFoundForClaimsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PropertyNotFoundForClaimsError";
  }
}

export type ClaimState = "verified" | "claimed" | "absent";

export type ResolvedClaim<T> = { state: ClaimState; value: T | null };

/** Runtime can never be verified, and the type says so. */
export type StatedClaim<T> = { state: "claimed" | "absent"; value: T | null };

export type PropertyResilience = {
  backupPowerKind: ResolvedClaim<BackupPowerKind>;
  backupPowerScope: ResolvedClaim<BackupPowerScope>;
  backupPowerHours: StatedClaim<number>;
  fibreDownMbps: ResolvedClaim<number>;
  routerOnBackup: ResolvedClaim<boolean>;
  securityArmedResponse: ResolvedClaim<boolean>;
  securityElectricFence: ResolvedClaim<boolean>;
  securityGated: ResolvedClaim<boolean>;
  securitySecureParking: ResolvedClaim<boolean>;
};

export type ClaimsRow = {
  backup_power_kind: BackupPowerKind | null;
  backup_power_scope: BackupPowerScope | null;
  backup_power_hours: number | null;
  fibre_down_mbps: number | null;
  router_on_backup: boolean | null;
  security_armed_response: boolean | null;
  security_electric_fence: boolean | null;
  security_gated: boolean | null;
  security_secure_parking: boolean | null;
};

export type ApprovalRow = { claim: string; approved_at: Date };

/**
 * A claim is verified only when the host stated it AND an approved piece of
 * evidence for it is inside the freshness window. A stated claim with no fresh
 * approval is `claimed`, and it must render visibly weaker than verified —
 * otherwise this is Airbnb's amenity checkbox with new labels.
 *
 * Absent is a third state, not a synonym for false: a property that never
 * mentioned an electric fence has not told us it lacks one.
 */
export function resolve<T>(value: T | null, approvedAt: Date | undefined, cutoff: Date): ResolvedClaim<T> {
  if (value === null || value === undefined) return { state: "absent", value: null };
  const verified = approvedAt !== undefined && new Date(approvedAt).getTime() > cutoff.getTime();
  return { state: verified ? "verified" : "claimed", value };
}

export function stated<T>(value: T | null): StatedClaim<T> {
  if (value === null || value === undefined) return { state: "absent", value: null };
  return { state: "claimed", value };
}

export async function resolveResilience(
  propertyId: string,
  now: Date = new Date(),
): Promise<PropertyResilience> {
  // ORDER IS LOAD-BEARING: claims are read BEFORE approvals. If an edit commits
  // between the two reads, this pairs the old value with an approval set the
  // edit has already emptied, which under-states to `claimed`. Reading
  // approvals first would pair the new value with a stale approval and show
  // `verified` for something nobody proved. Do not swap them.
  const claimRows = (await db.execute(sql`
    SELECT backup_power_kind, backup_power_scope, backup_power_hours, fibre_down_mbps,
           router_on_backup, security_armed_response, security_electric_fence,
           security_gated, security_secure_parking
      FROM properties WHERE id = ${propertyId}`)) as unknown as ClaimsRow[];
  const claims = claimRows[0];
  if (claims === undefined) {
    throw new PropertyNotFoundForClaimsError(`no such property: ${propertyId}`);
  }

  // The view already reduces each claim to its newest approval, so an older
  // approval cannot revive a badge the newest one let go stale.
  const approvalRows = (await db.execute(sql`
    SELECT claim, approved_at FROM property_claim_approval
     WHERE property_id = ${propertyId}`)) as unknown as ApprovalRow[];
  const approvals = new Map(approvalRows.map((r) => [r.claim, r.approved_at]));

  return buildResilience(claims, approvals, freshnessCutoff(now));
}

/**
 * The one place a claims row and its approvals become the three states. Both
 * the single-property read above and search call this, so the freshness
 * comparison cannot drift between display and filtering.
 */
export function buildResilience(
  claims: ClaimsRow,
  approvals: ReadonlyMap<string, Date>,
  cutoff: Date,
): PropertyResilience {
  const at = (claim: string) => approvals.get(claim);

  return {
    backupPowerKind: resolve(claims.backup_power_kind, at("backup_power_kind"), cutoff),
    backupPowerScope: resolve(claims.backup_power_scope, at("backup_power_scope"), cutoff),
    backupPowerHours: stated(claims.backup_power_hours),
    fibreDownMbps: resolve(claims.fibre_down_mbps, at("fibre_down_mbps"), cutoff),
    routerOnBackup: resolve(claims.router_on_backup, at("router_on_backup"), cutoff),
    securityArmedResponse: resolve(claims.security_armed_response, at("security_armed_response"), cutoff),
    securityElectricFence: resolve(claims.security_electric_fence, at("security_electric_fence"), cutoff),
    securityGated: resolve(claims.security_gated, at("security_gated"), cutoff),
    securitySecureParking: resolve(claims.security_secure_parking, at("security_secure_parking"), cutoff),
  };
}

/**
 * Writes claims and reports which values actually changed. The evidence for a
 * changed claim is superseded by a database trigger in the same transaction,
 * so a property is never briefly showing a verified badge for a value nobody
 * proved — and the same holds for any writer that is not this function.
 *
 * This is the load-bearing rule of the subsystem. A photograph that proved
 * "essentials" says nothing about "whole_property", so without this the badge
 * is farmable: claim something modest, get it verified, then edit it upward.
 *
 * Writing a claim's existing value is not a change. Otherwise a host saving a
 * form without touching the power fields would silently lose their badge.
 */
export async function updateClaims(
  propertyId: string,
  claims: ResilienceClaims,
): Promise<{ supersededClaims: string[] }> {
  validateClaims(claims);

  // undefined means "not provided", as in validateClaims; only null clears. An
  // unknown key is refused outright rather than looked up in CLAIM_COLUMNS,
  // where it could resolve to an inherited property.
  const fields: (keyof ResilienceClaims)[] = [];
  for (const [key, value] of Object.entries(claims)) {
    if (!Object.hasOwn(CLAIM_COLUMNS, key)) {
      throw new ClaimError(`unknown claim: ${key}`);
    }
    if (value !== undefined) fields.push(key as keyof ResilienceClaims);
  }
  if (fields.length === 0) return { supersededClaims: [] };

  return await db.transaction(async (tx) => {
    // FOR UPDATE so a concurrent edit cannot interleave between the read that
    // decides what changed and the write that acts on it.
    const currentRows = (await tx.execute(sql`
      SELECT backup_power_kind, backup_power_scope, backup_power_hours, fibre_down_mbps,
             router_on_backup, security_armed_response, security_electric_fence,
             security_gated, security_secure_parking
        FROM properties WHERE id = ${propertyId} FOR UPDATE`)) as unknown as ClaimsRow[];
    const current = currentRows[0];
    if (current === undefined) {
      throw new PropertyNotFoundForClaimsError(`no such property: ${propertyId}`);
    }

    // The input judged against the stored row: undefined keeps what is there,
    // null clears it. validateClaims only saw the fields being written, so it
    // cannot catch `kind = 'none'` landing on a property whose scope is already
    // 'whole_property'; this can, and does so under the row lock.
    assertCoherentBackupPower({
      backupPowerKind: fields.includes("backupPowerKind")
        ? (claims.backupPowerKind ?? null) : current.backup_power_kind,
      backupPowerScope: fields.includes("backupPowerScope")
        ? (claims.backupPowerScope ?? null) : current.backup_power_scope,
      routerOnBackup: fields.includes("routerOnBackup")
        ? (claims.routerOnBackup ?? null) : current.router_on_backup,
    });

    const changed: string[] = [];
    for (const field of fields) {
      const column = CLAIM_COLUMNS[field];
      const next = claims[field] ?? null;
      const previous = (current as unknown as Record<string, unknown>)[column] ?? null;
      if (next !== previous) changed.push(column);
    }

    // One statement, so the table CHECKs see the whole edit at once rather
    // than a half-applied one. The column names come from CLAIM_COLUMNS, never
    // from the caller, so sql.raw here cannot carry anything a caller chose.
    const assignments = fields.map((f) => sql`${sql.raw(CLAIM_COLUMNS[f])} = ${claims[f] ?? null}`);
    await tx.execute(sql`
      UPDATE properties SET ${sql.join(assignments, sql`, `)} WHERE id = ${propertyId}`);

    // Superseding the evidence for every claim in `changed` is the database's
    // job (trigger properties_supersede_evidence), so it holds for writers
    // other than this function too. `changed` is computed here only to report
    // it; the FOR UPDATE above is what serialises concurrent edits.
    return { supersededClaims: changed };
  });
}
