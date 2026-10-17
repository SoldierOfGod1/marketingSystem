import { db, sql } from "../db/client";
import {
  freshnessCutoff, type BackupPowerKind, type BackupPowerScope,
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

type ApprovalRow = { claim: string; approved_at: Date };

/**
 * A claim is verified only when the host stated it AND an approved piece of
 * evidence for it is inside the freshness window. A stated claim with no fresh
 * approval is `claimed`, and it must render visibly weaker than verified —
 * otherwise this is Airbnb's amenity checkbox with new labels.
 *
 * Absent is a third state, not a synonym for false: a property that never
 * mentioned an electric fence has not told us it lacks one.
 */
function resolve<T>(value: T | null, approvedAt: Date | undefined, cutoff: Date): ResolvedClaim<T> {
  if (value === null || value === undefined) return { state: "absent", value: null };
  const verified = approvedAt !== undefined && new Date(approvedAt).getTime() > cutoff.getTime();
  return { state: verified ? "verified" : "claimed", value };
}

function stated<T>(value: T | null): StatedClaim<T> {
  if (value === null || value === undefined) return { state: "absent", value: null };
  return { state: "claimed", value };
}

export async function resolveResilience(
  propertyId: string,
  now: Date = new Date(),
): Promise<PropertyResilience> {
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

  const cutoff = freshnessCutoff(now);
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
