// src/domain/resilience.ts

export class ClaimError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ClaimError";
  }
}

export const BACKUP_POWER_KINDS = ["none", "inverter", "solar", "generator"] as const;
export type BackupPowerKind = (typeof BACKUP_POWER_KINDS)[number];

export const BACKUP_POWER_SCOPES = ["none", "essentials", "whole_property"] as const;
export type BackupPowerScope = (typeof BACKUP_POWER_SCOPES)[number];

/**
 * none < essentials < whole_property, so a guest filtering for "essentials"
 * also gets whole-property places. One map, so no comparison anywhere else has
 * to know the order.
 */
const SCOPE_RANK: Record<BackupPowerScope, number> = {
  none: 0,
  essentials: 1,
  whole_property: 2,
};

/**
 * Which scopes satisfy a given minimum, derived from the one rank map above so
 * the ordering is never written down twice. Search needs this set form to build
 * a SQL `= ANY(...)`; nothing else may re-express the ordering.
 */
export const SCOPES_AT_LEAST: Record<BackupPowerScope, readonly BackupPowerScope[]> =
  Object.fromEntries(
    BACKUP_POWER_SCOPES.map((minimum) => [
      minimum,
      BACKUP_POWER_SCOPES.filter((candidate) => SCOPE_RANK[candidate] >= SCOPE_RANK[minimum]),
    ]),
  ) as unknown as Record<BackupPowerScope, readonly BackupPowerScope[]>;

export function scopeAtLeast(actual: BackupPowerScope | null, minimum: BackupPowerScope): boolean {
  if (actual === null) return false;
  return SCOPES_AT_LEAST[minimum].includes(actual);
}

/**
 * The claims a photograph can honestly prove. backup_power_hours is absent on
 * purpose and the database CHECK agrees: a photo shows an inverter, not how
 * long it carries the house.
 */
export const VERIFIABLE_CLAIMS = [
  "backup_power_kind", "backup_power_scope", "fibre_down_mbps", "router_on_backup",
  "security_armed_response", "security_electric_fence", "security_gated", "security_secure_parking",
] as const;
export type VerifiableClaim = (typeof VERIFIABLE_CLAIMS)[number];

export function isVerifiableClaim(name: string): name is VerifiableClaim {
  return (VERIFIABLE_CLAIMS as readonly string[]).includes(name);
}

export type ResilienceClaims = {
  backupPowerKind?: BackupPowerKind | null;
  backupPowerScope?: BackupPowerScope | null;
  backupPowerHours?: number | null;
  fibreDownMbps?: number | null;
  routerOnBackup?: boolean | null;
  securityArmedResponse?: boolean | null;
  securityElectricFence?: boolean | null;
  securityGated?: boolean | null;
  securitySecureParking?: boolean | null;
};

/** Each claim field and the column it is stored in. */
export const CLAIM_COLUMNS: Record<keyof ResilienceClaims, string> = {
  backupPowerKind: "backup_power_kind",
  backupPowerScope: "backup_power_scope",
  backupPowerHours: "backup_power_hours",
  fibreDownMbps: "fibre_down_mbps",
  routerOnBackup: "router_on_backup",
  securityArmedResponse: "security_armed_response",
  securityElectricFence: "security_electric_fence",
  securityGated: "security_gated",
  securitySecureParking: "security_secure_parking",
};

const BOOLEAN_CLAIMS = [
  "routerOnBackup", "securityArmedResponse", "securityElectricFence",
  "securityGated", "securitySecureParking",
] as const;

function requireOneOf(field: string, value: unknown, allowed: readonly string[]): void {
  if (typeof value !== "string" || !allowed.includes(value)) {
    throw new ClaimError(`${field} must be one of ${allowed.join(", ")}, got ${JSON.stringify(value)}`);
  }
}

function requireWholeNumberInRange(field: string, value: unknown, min: number, max: number): void {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new ClaimError(
      `${field} must be a whole number from ${min} to ${max}, got ${JSON.stringify(value)}`,
    );
  }
}

/**
 * A listing cannot state that it has no backup power and also state that it has
 * some. Takes the three fields as a set because the check is about their
 * combination: undefined and null both mean "not stated", which constrains
 * nothing, exactly as in the database CHECK (backup_power_coherent).
 *
 * validateClaims calls this on the fields being written; updateClaims calls it
 * again on those fields merged over the stored row, because an edit that sets
 * only `kind = 'none'` must be judged against the scope already on file.
 */
export function assertCoherentBackupPower(fields: {
  backupPowerKind?: BackupPowerKind | null;
  backupPowerScope?: BackupPowerScope | null;
  routerOnBackup?: boolean | null;
}): void {
  if (fields.backupPowerKind !== "none") return;
  if (fields.backupPowerScope === "essentials" || fields.backupPowerScope === "whole_property") {
    throw new ClaimError(
      `a listing cannot have backup power kind "none" and backup power scope ` +
        `"${fields.backupPowerScope}". Change the kind to the equipment you have, or the scope to "none".`,
    );
  }
  if (fields.routerOnBackup === true) {
    throw new ClaimError(
      `a listing cannot have backup power kind "none" and also say the router stays on during ` +
        `load shedding. Change the kind to the equipment you have, or set router on backup to false.`,
    );
  }
}

/**
 * Validates a partial set of claims. A field that is absent is left alone; a
 * field set to null clears the claim. Both differ from false, which states the
 * thing is absent — that distinction is the whole basis of the three display
 * states, so it is never normalised away here.
 */
export function validateClaims(input: ResilienceClaims): ResilienceClaims {
  if (input.backupPowerKind !== undefined && input.backupPowerKind !== null) {
    requireOneOf("backupPowerKind", input.backupPowerKind, BACKUP_POWER_KINDS);
  }
  if (input.backupPowerScope !== undefined && input.backupPowerScope !== null) {
    requireOneOf("backupPowerScope", input.backupPowerScope, BACKUP_POWER_SCOPES);
  }
  if (input.backupPowerHours !== undefined && input.backupPowerHours !== null) {
    requireWholeNumberInRange("backupPowerHours", input.backupPowerHours, 1, 48);
  }
  if (input.fibreDownMbps !== undefined && input.fibreDownMbps !== null) {
    requireWholeNumberInRange("fibreDownMbps", input.fibreDownMbps, 1, 10000);
  }
  for (const field of BOOLEAN_CLAIMS) {
    const value = input[field];
    if (value !== undefined && value !== null && typeof value !== "boolean") {
      throw new ClaimError(`${field} must be true or false, got ${JSON.stringify(value)}`);
    }
  }
  assertCoherentBackupPower(input);
  return input;
}

const DEFAULT_FRESHNESS_DAYS = 180;

export function readFreshnessDays(raw: string | undefined): number {
  if (raw === undefined) return DEFAULT_FRESHNESS_DAYS;
  const days = Number(raw);
  if (!/^\d+$/.test(raw.trim()) || !Number.isSafeInteger(days) || days < 1 || days > 3650) {
    throw new Error(
      `RESILIENCE_FRESHNESS_DAYS must be a whole number of days from 1 to 3650, got "${raw}"`,
    );
  }
  return days;
}

// Evaluated at import so a misconfigured environment fails at startup.
/**
 * How long an approved verification counts for. Batteries age and equipment
 * fails, so a verification from two years ago means little; 90 days would be
 * more honest but would nag hosts into ignoring it. 180 days, pending the
 * owner's confirmation.
 */
export const RESILIENCE_FRESHNESS_DAYS = readFreshnessDays(process.env.RESILIENCE_FRESHNESS_DAYS);

export function freshnessCutoff(now: Date = new Date()): Date {
  return new Date(now.getTime() - RESILIENCE_FRESHNESS_DAYS * 86_400_000);
}
