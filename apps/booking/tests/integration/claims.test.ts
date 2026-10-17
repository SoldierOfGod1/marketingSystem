import { describe, it, expect, beforeEach } from "vitest";
import { db, sql } from "../../src/db/client";
import { resolveResilience } from "../../src/domain/claims";
import { RESILIENCE_FRESHNESS_DAYS } from "../../src/domain/resilience";

beforeEach(async () => {
  await db.execute(sql`DELETE FROM property_evidence`);
  await db.execute(sql`DELETE FROM payouts`);
  await db.execute(sql`DELETE FROM payments`);
  await db.execute(sql`DELETE FROM bookings`);
  await db.execute(sql`DELETE FROM properties`);
  await db.execute(sql`DELETE FROM hosts`);
  await db.execute(sql`INSERT INTO hosts (id,name,email) VALUES ('h1','Host','h@x.co.za')`);
  await db.execute(sql`
    INSERT INTO properties (id,host_id,name,suburb,base_rate_cents,max_guests)
    VALUES ('p1','h1','Cottage','Ballito',85000,4)`);
});

async function approvedDaysAgo(claim: string, days: number, id = claim): Promise<void> {
  await db.execute(sql`
    INSERT INTO property_evidence (id,property_id,claim,file_key,status,reviewed_at)
    VALUES (${id},'p1',${claim},'k','approved', now() - (${days} || ' days')::interval)`);
}

describe("resolveResilience", () => {
  it("reports a claim with no value as absent", async () => {
    const r = await resolveResilience("p1");
    expect(r.backupPowerKind).toEqual({ state: "absent", value: null });
  });

  it("reports a stated claim with no evidence as claimed, never verified", async () => {
    await db.execute(sql`UPDATE properties SET backup_power_kind='inverter' WHERE id='p1'`);
    const r = await resolveResilience("p1");
    expect(r.backupPowerKind).toEqual({ state: "claimed", value: "inverter" });
  });

  it("reports a stated claim with fresh approved evidence as verified", async () => {
    await db.execute(sql`UPDATE properties SET backup_power_kind='inverter' WHERE id='p1'`);
    await approvedDaysAgo("backup_power_kind", 10);
    const r = await resolveResilience("p1");
    expect(r.backupPowerKind).toEqual({ state: "verified", value: "inverter" });
  });

  // Review Focus 5: the boundary is deliberate, not an accident of > vs >=.
  it("treats an approval exactly at the freshness boundary as stale", async () => {
    await db.execute(sql`UPDATE properties SET router_on_backup=true WHERE id='p1'`);
    await approvedDaysAgo("router_on_backup", RESILIENCE_FRESHNESS_DAYS);
    const r = await resolveResilience("p1");
    expect(r.routerOnBackup.state).toBe("claimed");
  });

  // The test above cannot tell > from >=: the row is written before resolve()
  // reads the clock, so it is always a few ms stale. Pin `now` to the exact
  // instant instead, so the approval lands precisely on the cutoff.
  it("is stale at the exact millisecond of the cutoff, verified one millisecond inside", async () => {
    await db.execute(sql`UPDATE properties SET router_on_backup=true WHERE id='p1'`);
    await approvedDaysAgo("router_on_backup", 10);
    const rows = (await db.execute(sql`
      SELECT approved_at FROM property_claim_approval WHERE property_id='p1'`)) as unknown as { approved_at: Date }[];
    const approvedAt = new Date(rows[0]!.approved_at).getTime();
    const windowMs = RESILIENCE_FRESHNESS_DAYS * 86_400_000;
    const atBoundary = await resolveResilience("p1", new Date(approvedAt + windowMs));
    expect(atBoundary.routerOnBackup.state).toBe("claimed");
    const justInside = await resolveResilience("p1", new Date(approvedAt + windowMs - 1));
    expect(justInside.routerOnBackup.state).toBe("verified");
  });

  it("treats an approval one day inside the boundary as verified", async () => {
    await db.execute(sql`UPDATE properties SET router_on_backup=true WHERE id='p1'`);
    await approvedDaysAgo("router_on_backup", RESILIENCE_FRESHNESS_DAYS - 1);
    const r = await resolveResilience("p1");
    expect(r.routerOnBackup.state).toBe("verified");
  });

  // Review Focus 2: an older approval must not revive a badge the newest let go.
  it("uses the newest approval, so an old one cannot revive a stale badge", async () => {
    await db.execute(sql`UPDATE properties SET router_on_backup=true WHERE id='p1'`);
    await approvedDaysAgo("router_on_backup", 5, "fresh");
    await approvedDaysAgo("router_on_backup", 400, "ancient");
    const r = await resolveResilience("p1");
    expect(r.routerOnBackup.state).toBe("verified");
  });

  it("does not verify from a rejected or pending row", async () => {
    await db.execute(sql`UPDATE properties SET security_gated=true WHERE id='p1'`);
    await db.execute(sql`
      INSERT INTO property_evidence (id,property_id,claim,file_key,status,reviewed_at,reject_reason)
      VALUES ('r1','p1','security_gated','k','rejected', now(), 'gate is not locked')`);
    await db.execute(sql`
      INSERT INTO property_evidence (id,property_id,claim,file_key,status)
      VALUES ('p2','p1','security_gated','k','pending')`);
    const r = await resolveResilience("p1");
    expect(r.securityGated.state).toBe("claimed");
  });

  it("keeps false distinct from absent, so 'no fence' never reads as 'did not say'", async () => {
    await db.execute(sql`UPDATE properties SET security_electric_fence=false WHERE id='p1'`);
    const r = await resolveResilience("p1");
    expect(r.securityElectricFence).toEqual({ state: "claimed", value: false });
    expect(r.securityGated).toEqual({ state: "absent", value: null });
  });

  it("never reports runtime as verified, even with approved evidence elsewhere", async () => {
    await db.execute(sql`UPDATE properties SET backup_power_hours=6 WHERE id='p1'`);
    await approvedDaysAgo("backup_power_kind", 1);
    const r = await resolveResilience("p1");
    expect(r.backupPowerHours).toEqual({ state: "claimed", value: 6 });
  });

  it("resolves against an explicit now, so the window is testable", async () => {
    await db.execute(sql`UPDATE properties SET router_on_backup=true WHERE id='p1'`);
    await approvedDaysAgo("router_on_backup", 10);
    const future = new Date(Date.now() + (RESILIENCE_FRESHNESS_DAYS + 5) * 86_400_000);
    const r = await resolveResilience("p1", future);
    expect(r.routerOnBackup.state).toBe("claimed");
  });
});
