// The superseding rule is owned by a database trigger, so these tests write
// with raw SQL and never go through updateClaims.
import { describe, it, expect, beforeEach } from "vitest";
import { db, sql } from "../../src/db/client";
import { resolveResilience } from "../../src/domain/claims";

type StatusRow = { id: string; status: string };

const statuses = async () =>
  new Map(((await db.execute(sql`SELECT id, status FROM property_evidence`)) as unknown as StatusRow[])
    .map((r) => [r.id, r.status]));

beforeEach(async () => {
  await db.execute(sql`DELETE FROM property_evidence`);
  await db.execute(sql`DELETE FROM payouts`);
  await db.execute(sql`DELETE FROM payments`);
  await db.execute(sql`DELETE FROM bookings`);
  await db.execute(sql`DELETE FROM properties`);
  await db.execute(sql`DELETE FROM hosts`);
  await db.execute(sql`INSERT INTO hosts (id,name,email) VALUES ('h1','Host','h@x.co.za')`);
  await db.execute(sql`
    INSERT INTO properties (id,host_id,name,suburb,base_rate_cents,max_guests,
                            backup_power_kind, backup_power_scope, backup_power_hours)
    VALUES ('p1','h1','Cottage','Ballito',85000,4,'inverter','essentials',4)`);
  await db.execute(sql`
    INSERT INTO property_evidence (id,property_id,claim,file_key,status,reviewed_at)
    VALUES ('e_scope','p1','backup_power_scope','k','approved', now() - interval '5 days'),
           ('e_kind','p1','backup_power_kind','k','approved', now() - interval '5 days')`);
  await db.execute(sql`
    INSERT INTO property_evidence (id,property_id,claim,file_key,status)
    VALUES ('e_scope_pending','p1','backup_power_scope','k','pending')`);
});

describe("superseding trigger", () => {
  // The point of moving the rule into the database: a writer that is not
  // updateClaims (a host UI in another codebase, a psql correction) must not be
  // able to leave a badge standing for a value nobody proved.
  it("drops the badge when a claim is edited by plain SQL", async () => {
    expect((await resolveResilience("p1")).backupPowerScope.state).toBe("verified");
    await db.execute(sql`UPDATE properties SET backup_power_scope = 'whole_property' WHERE id = 'p1'`);
    expect(await resolveResilience("p1")).toMatchObject({
      backupPowerScope: { state: "claimed", value: "whole_property" },
      backupPowerKind: { state: "verified", value: "inverter" },
    });
  });

  it("supersedes pending evidence as well, and leaves other claims alone", async () => {
    await db.execute(sql`UPDATE properties SET backup_power_scope = 'whole_property' WHERE id = 'p1'`);
    const s = await statuses();
    expect(s.get("e_scope")).toBe("superseded");
    expect(s.get("e_scope_pending")).toBe("superseded");
    expect(s.get("e_kind")).toBe("approved");
  });

  it("treats clearing a claim to NULL as a change", async () => {
    await db.execute(sql`UPDATE properties SET backup_power_scope = NULL WHERE id = 'p1'`);
    expect((await statuses()).get("e_scope")).toBe("superseded");
  });

  it("treats stating a previously unstated claim as a change", async () => {
    await db.execute(sql`
      INSERT INTO property_evidence (id,property_id,claim,file_key,status)
      VALUES ('e_fibre','p1','fibre_down_mbps','k','pending')`);
    await db.execute(sql`UPDATE properties SET fibre_down_mbps = 100 WHERE id = 'p1'`);
    expect((await statuses()).get("e_fibre")).toBe("superseded");
  });

  it("does not supersede when the same value is written back", async () => {
    await db.execute(sql`UPDATE properties SET backup_power_scope = 'essentials' WHERE id = 'p1'`);
    expect((await statuses()).get("e_scope")).toBe("approved");
  });

  it("does not error, or touch evidence, when only backup_power_hours changes", async () => {
    await db.execute(sql`UPDATE properties SET backup_power_hours = 12 WHERE id = 'p1'`);
    const s = await statuses();
    expect(s.get("e_scope")).toBe("approved");
    expect(s.get("e_kind")).toBe("approved");
  });

  it("ignores an unrelated column", async () => {
    await db.execute(sql`UPDATE properties SET name = 'Renamed' WHERE id = 'p1'`);
    expect((await statuses()).get("e_scope")).toBe("approved");
  });
});
