import { describe, it, expect, beforeEach } from "vitest";
import { db, sql } from "../../src/db/client";

type CountRow = { n: number };

async function one<T>(query: ReturnType<typeof sql>): Promise<T> {
  const row = (await db.execute(query) as unknown as T[])[0];
  if (row === undefined) throw new Error("expected a row, got none");
  return row;
}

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

describe("resilience schema", () => {
  it("accepts the claim values the spec allows", async () => {
    await db.execute(sql`
      UPDATE properties SET backup_power_kind='inverter', backup_power_scope='whole_property',
             backup_power_hours=6, fibre_down_mbps=100, router_on_backup=true,
             security_armed_response=true, security_electric_fence=false,
             security_gated=true, security_secure_parking=false
       WHERE id='p1'`);
    const r = await one<{ backup_power_kind: string; security_electric_fence: boolean }>(
      sql`SELECT backup_power_kind, security_electric_fence FROM properties WHERE id='p1'`);
    expect(r.backup_power_kind).toBe("inverter");
    expect(r.security_electric_fence).toBe(false);
  });

  it("leaves every claim NULL by default, which is not the same as false", async () => {
    const r = await one<{ router_on_backup: boolean | null; backup_power_kind: string | null }>(
      sql`SELECT router_on_backup, backup_power_kind FROM properties WHERE id='p1'`);
    expect(r.router_on_backup).toBeNull();
    expect(r.backup_power_kind).toBeNull();
  });

  it("refuses an unknown backup power kind", async () => {
    await expect(db.execute(sql`UPDATE properties SET backup_power_kind='magic' WHERE id='p1'`))
      .rejects.toThrow();
  });

  it("refuses an unknown scope and an out-of-range runtime", async () => {
    await expect(db.execute(sql`UPDATE properties SET backup_power_scope='some' WHERE id='p1'`))
      .rejects.toThrow();
    await expect(db.execute(sql`UPDATE properties SET backup_power_hours=0 WHERE id='p1'`))
      .rejects.toThrow();
    await expect(db.execute(sql`UPDATE properties SET backup_power_hours=49 WHERE id='p1'`))
      .rejects.toThrow();
  });

  // Review Focus: a photograph cannot prove runtime, so the database must not
  // let anyone attach evidence to it. Enforced by CHECK, not by a comment.
  it("refuses evidence against backup_power_hours", async () => {
    await expect(db.execute(sql`
      INSERT INTO property_evidence (id,property_id,claim,file_key,status)
      VALUES ('e1','p1','backup_power_hours','k1','pending')`)).rejects.toThrow();
  });

  it("accepts evidence against a verifiable claim", async () => {
    await db.execute(sql`
      INSERT INTO property_evidence (id,property_id,claim,file_key,status)
      VALUES ('e1','p1','backup_power_kind','k1','pending')`);
    expect((await one<CountRow>(sql`SELECT count(*)::int AS n FROM property_evidence`)).n).toBe(1);
  });

  it("requires a review timestamp for anything that is not pending", async () => {
    await expect(db.execute(sql`
      INSERT INTO property_evidence (id,property_id,claim,file_key,status)
      VALUES ('e2','p1','backup_power_kind','k1','approved')`)).rejects.toThrow();
    await expect(db.execute(sql`
      INSERT INTO property_evidence (id,property_id,claim,file_key,status,reviewed_at)
      VALUES ('e3','p1','backup_power_kind','k1','pending', now())`)).rejects.toThrow();
  });

  it("requires a reason on a rejection, so a host can be told what to fix", async () => {
    await expect(db.execute(sql`
      INSERT INTO property_evidence (id,property_id,claim,file_key,status,reviewed_at)
      VALUES ('e4','p1','backup_power_kind','k1','rejected', now())`)).rejects.toThrow();
    await db.execute(sql`
      INSERT INTO property_evidence (id,property_id,claim,file_key,status,reviewed_at,reject_reason)
      VALUES ('e5','p1','backup_power_kind','k1','rejected', now(), 'photo shows a UPS, not an inverter')`);
    expect((await one<CountRow>(sql`SELECT count(*)::int AS n FROM property_evidence`)).n).toBe(1);
  });

  it("deletes evidence with its property", async () => {
    await db.execute(sql`
      INSERT INTO property_evidence (id,property_id,claim,file_key,status)
      VALUES ('e6','p1','router_on_backup','k1','pending')`);
    await db.execute(sql`DELETE FROM bookings WHERE property_id='p1'`);
    await db.execute(sql`DELETE FROM properties WHERE id='p1'`);
    expect((await one<CountRow>(sql`SELECT count(*)::int AS n FROM property_evidence`)).n).toBe(0);
  });

  // Review Focus 2: the newest approval decides.
  it("the view reports only the newest approval per claim", async () => {
    await db.execute(sql`
      INSERT INTO property_evidence (id,property_id,claim,file_key,status,reviewed_at)
      VALUES ('e7','p1','backup_power_kind','k1','approved', now() - interval '300 days'),
             ('e8','p1','backup_power_kind','k2','approved', now() - interval '10 days'),
             ('e9','p1','router_on_backup','k3','pending', NULL)`);
    const rows = await db.execute(sql`
      SELECT claim, approved_at FROM property_claim_approval WHERE property_id='p1'`) as unknown as
      { claim: string; approved_at: Date }[];
    expect(rows).toHaveLength(1);
    expect(rows[0]!.claim).toBe("backup_power_kind");
    const ageDays = (Date.now() - new Date(rows[0]!.approved_at).getTime()) / 86_400_000;
    expect(ageDays).toBeLessThan(20);
  });
});
