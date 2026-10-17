// Three places must agree on the claim set: VERIFIABLE_CLAIMS, the claim CHECK
// enum, and the branches of supersede_changed_claim_evidence(). This test walks
// the exported tuple, so a ninth claim added there demands a case here, and a
// forgotten trigger branch makes that case fail.
import { describe, it, expect, beforeEach } from "vitest";
import { db, sql } from "../../src/db/client";
import { CLAIM_COLUMNS, VERIFIABLE_CLAIMS, type VerifiableClaim } from "../../src/domain/resilience";

type ClaimValue = boolean | number | string;
const VALUES: Record<VerifiableClaim, { before: ClaimValue; after: ClaimValue }> = {
  backup_power_kind: { before: "inverter", after: "solar" },
  backup_power_scope: { before: "essentials", after: "whole_property" },
  fibre_down_mbps: { before: 100, after: 200 },
  router_on_backup: { before: true, after: false },
  security_armed_response: { before: true, after: false },
  security_electric_fence: { before: true, after: false },
  security_gated: { before: true, after: false },
  security_secure_parking: { before: true, after: false },
};

const columnOf = (claim: VerifiableClaim): string => {
  const column = Object.values(CLAIM_COLUMNS).find((c) => c === claim);
  if (column === undefined) throw new Error(`no CLAIM_COLUMNS entry for ${claim}`);
  return column;
};

beforeEach(async () => {
  await db.execute(sql`DELETE FROM property_evidence`);
  await db.execute(sql`DELETE FROM payouts`);
  await db.execute(sql`DELETE FROM payments`);
  await db.execute(sql`DELETE FROM bookings`);
  await db.execute(sql`DELETE FROM properties`);
  await db.execute(sql`DELETE FROM hosts`);
  await db.execute(sql`INSERT INTO hosts (id,name,email) VALUES ('h1','Host','h@x.co.za')`);
});

describe("trigger covers every verifiable claim", () => {
  it.each(VERIFIABLE_CLAIMS)("%s: a raw UPDATE supersedes its approved evidence", async (claim) => {
    const column = columnOf(claim);
    const { before, after } = VALUES[claim];
    // Column names come from CLAIM_COLUMNS (code constants), never from input.
    await db.execute(sql`
      INSERT INTO properties (id,host_id,name,suburb,base_rate_cents,max_guests)
      VALUES ('p1','h1','Cottage','Ballito',85000,4)`);
    await db.execute(sql`UPDATE properties SET ${sql.raw(column)} = ${before} WHERE id = 'p1'`);
    await db.execute(sql`
      INSERT INTO property_evidence (id,property_id,claim,file_key,status,reviewed_at)
      VALUES ('e1','p1',${claim},'k','approved', now() - interval '1 day')`);

    await db.execute(sql`UPDATE properties SET ${sql.raw(column)} = ${after} WHERE id = 'p1'`);

    const rows = (await db.execute(
      sql`SELECT status FROM property_evidence WHERE id = 'e1'`,
    )) as unknown as { status: string }[];
    expect(rows[0]?.status).toBe("superseded");
  });
});
