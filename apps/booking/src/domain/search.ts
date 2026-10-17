// src/domain/search.ts
import { db, sql } from "../db/client";
import { johannesburgToday, StayError, validateStay } from "./dates";
import { buildResilience, type ApprovalRow, type ClaimsRow, type PropertyResilience } from "./claims";
import { freshnessCutoff, SCOPES_AT_LEAST, type BackupPowerScope } from "./resilience";


export type SearchFilters = {
  suburb?: string;
  guests?: number;
  checkIn?: string;
  checkOut?: string;
  minBackupScope?: BackupPowerScope;
  minFibreMbps?: number;
  routerOnBackup?: boolean;
  securityArmedResponse?: boolean;
  securityElectricFence?: boolean;
  securityGated?: boolean;
  securitySecureParking?: boolean;
  verifiedOnly?: boolean;
  /** Page size; defaults to DEFAULT_SEARCH_LIMIT, at most MAX_SEARCH_LIMIT. */
  limit?: number;
  /** Rows to skip; at most MAX_SEARCH_OFFSET. */
  offset?: number;
};

export const DEFAULT_SEARCH_LIMIT = 50;
export const MAX_SEARCH_LIMIT = 200;
/** Past this, paging is the wrong tool: a deep OFFSET scans and discards every row before it. */
export const MAX_SEARCH_OFFSET = 10_000;

export class SearchFilterError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SearchFilterError";
  }
}

function pageOf(filters: SearchFilters): { limit: number; offset: number } {
  const limit = filters.limit ?? DEFAULT_SEARCH_LIMIT;
  const offset = filters.offset ?? 0;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_SEARCH_LIMIT) {
    throw new SearchFilterError(`limit must be a whole number from 1 to ${MAX_SEARCH_LIMIT}, got ${JSON.stringify(limit)}`);
  }
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > MAX_SEARCH_OFFSET) {
    throw new SearchFilterError(`offset must be a whole number from 0 to ${MAX_SEARCH_OFFSET}, got ${JSON.stringify(offset)}`);
  }
  return { limit, offset };
}

export type SearchHit = {
  propertyId: string;
  name: string;
  suburb: string;
  baseRateCents: number;
  /**
   * Each claim as verified, claimed or absent. A results page must render from
   * this, never from the filters the guest searched with: a filter is a claim
   * filter, and showing it as a fact is how a claimed inverter ends up looking
   * identical to a verified one.
   */
  resilience: PropertyResilience;
};

type HitRow = ClaimsRow & { id: string; name: string; suburb: string; base_rate_cents: number };
type HitApprovalRow = ApprovalRow & { property_id: string };

/**
 * Every resilience filter is a claim filter. With `verifiedOnly`, each one also
 * requires a fresh approval for that claim — which is the only thing that gives
 * a host who actually installed an inverter an advantage over one who ticked a
 * box. Without it the data rots into another ignored checkbox.
 */
export async function searchProperties(
  filters: SearchFilters,
  now: Date = new Date(),
): Promise<SearchHit[]> {
  const { limit, offset } = pageOf(filters);

  // Exactly one date is a malformed range, not an absent one: silently
  // dropping it would show a guest listings that are fully booked.
  if ((filters.checkIn === undefined) !== (filters.checkOut === undefined)) {
    throw new StayError("checkIn and checkOut must be supplied together, or both left out");
  }
  if (filters.checkIn !== undefined && filters.checkOut !== undefined) {
    // `today` derives from `now`, so pinning `now` pins both the freshness
    // cutoff and the past-date check.
    validateStay(filters.checkIn, filters.checkOut, johannesburgToday(now));
  }

  const cutoffDate = freshnessCutoff(now);
  const cutoff = cutoffDate.toISOString();
  const where = [sql`p.active = true`];

  // Both sides normalised, matching idx_properties_suburb.
  if (filters.suburb !== undefined) {
    where.push(sql`lower(trim(p.suburb)) = lower(trim(${filters.suburb}))`);
  }
  if (filters.guests !== undefined) where.push(sql`p.max_guests >= ${filters.guests}`);

  // A booking blocks a stay only while it holds the dates. A hold whose
  // held_until has passed no longer does, even before the sweeper marks it
  // expired; createPayment refuses to trust `status` alone for the same reason. Ranges are [), so a
  // booking that ends on the new check-in day does not overlap.
  if (filters.checkIn !== undefined && filters.checkOut !== undefined) {
    where.push(sql`NOT EXISTS (
      SELECT 1 FROM bookings b
       WHERE b.property_id = p.id
         AND b.status IN ('held','confirmed','checked_in')
         AND (b.status <> 'held' OR b.held_until > now())
         AND daterange(b.check_in, b.check_out, '[)')
             && daterange(${filters.checkIn}::date, ${filters.checkOut}::date, '[)'))`);
  }

  const verifiedClause = (claim: string) =>
    filters.verifiedOnly === true
      ? sql` AND EXISTS (SELECT 1 FROM property_claim_approval a
                          WHERE a.property_id = p.id AND a.claim = ${claim}
                            AND a.approved_at > ${cutoff}::timestamptz)`
      : sql``;

  if (filters.minBackupScope !== undefined) {
    const allowed = SCOPES_AT_LEAST[filters.minBackupScope];
    where.push(sql`(p.backup_power_scope IN (${sql.join(allowed.map((s) => sql`${s}`), sql`, `)})${verifiedClause("backup_power_scope")})`);
  }
  if (filters.minFibreMbps !== undefined) {
    where.push(sql`(p.fibre_down_mbps >= ${filters.minFibreMbps}${verifiedClause("fibre_down_mbps")})`);
  }

  const booleanFilters: readonly [keyof SearchFilters, string][] = [
    ["routerOnBackup", "router_on_backup"],
    ["securityArmedResponse", "security_armed_response"],
    ["securityElectricFence", "security_electric_fence"],
    ["securityGated", "security_gated"],
    ["securitySecureParking", "security_secure_parking"],
  ];
  for (const [field, column] of booleanFilters) {
    const wanted = filters[field];
    if (wanted === undefined) continue;
    where.push(sql`(p.${sql.raw(column)} = ${wanted}${verifiedClause(column)})`);
  }

  const rows = (await db.execute(sql`
    SELECT p.id, p.name, p.suburb, p.base_rate_cents,
           p.backup_power_kind, p.backup_power_scope, p.backup_power_hours, p.fibre_down_mbps,
           p.router_on_backup, p.security_armed_response, p.security_electric_fence,
           p.security_gated, p.security_secure_parking
      FROM properties p
     WHERE ${sql.join(where, sql` AND `)}
     ORDER BY p.base_rate_cents, p.id
     LIMIT ${limit} OFFSET ${offset}`)) as unknown as HitRow[];

  if (rows.length === 0) return [];

  // A second query rather than a json_object_agg join: the approvals are
  // collected for just the matched ids and joined here, which keeps the main
  // query's row-per-property shape (and its ORDER BY and any later LIMIT)
  // untouched. The claims are read first and approvals second, for the same
  // reason as in resolveResilience.
  const approvalRows = (await db.execute(sql`
    SELECT property_id, claim, approved_at FROM property_claim_approval
     WHERE property_id IN (${sql.join(rows.map((r) => sql`${r.id}`), sql`, `)})`)) as unknown as HitApprovalRow[];
  const approvalsByProperty = new Map<string, Map<string, Date>>();
  for (const a of approvalRows) {
    const forProperty = approvalsByProperty.get(a.property_id) ?? new Map<string, Date>();
    forProperty.set(a.claim, a.approved_at);
    approvalsByProperty.set(a.property_id, forProperty);
  }

  return rows.map((r) => ({
    propertyId: r.id,
    name: r.name,
    suburb: r.suburb,
    baseRateCents: r.base_rate_cents,
    resilience: buildResilience(r, approvalsByProperty.get(r.id) ?? new Map(), cutoffDate),
  }));
}
