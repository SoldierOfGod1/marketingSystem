// src/domain/search.ts
import { db, sql } from "../db/client";
import { validateStay } from "./dates";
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
};

export type SearchHit = {
  propertyId: string;
  name: string;
  suburb: string;
  baseRateCents: number;
};

type HitRow = { id: string; name: string; suburb: string; base_rate_cents: number };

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
  if (filters.checkIn !== undefined && filters.checkOut !== undefined) {
    validateStay(filters.checkIn, filters.checkOut);
  }

  const cutoff = freshnessCutoff(now).toISOString();
  const where = [sql`p.active = true`];

  if (filters.suburb !== undefined) where.push(sql`p.suburb = ${filters.suburb}`);
  if (filters.guests !== undefined) where.push(sql`p.max_guests >= ${filters.guests}`);

  // A booking blocks a stay only while it holds the dates. Ranges are [), so a
  // booking that ends on the new check-in day does not overlap.
  if (filters.checkIn !== undefined && filters.checkOut !== undefined) {
    where.push(sql`NOT EXISTS (
      SELECT 1 FROM bookings b
       WHERE b.property_id = p.id
         AND b.status IN ('held','confirmed','checked_in')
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
    SELECT p.id, p.name, p.suburb, p.base_rate_cents
      FROM properties p
     WHERE ${sql.join(where, sql` AND `)}
     ORDER BY p.base_rate_cents, p.id`)) as unknown as HitRow[];

  return rows.map((r) => ({
    propertyId: r.id,
    name: r.name,
    suburb: r.suburb,
    baseRateCents: r.base_rate_cents,
  }));
}
