import { describe, it, expect, beforeEach } from "vitest";
import { db, sql } from "../../src/db/client";
import { updateClaims, resolveResilience } from "../../src/domain/claims";
import { ClaimError } from "../../src/domain/resilience";
import { submitEvidence, approveEvidence, EvidenceError } from "../../src/domain/evidence";

type StatusRow = { status: string };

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
    INSERT INTO properties (id,host_id,name,suburb,base_rate_cents,max_guests,
                            backup_power_kind, backup_power_scope)
    VALUES ('p1','h1','Cottage','Ballito',85000,4,'inverter','essentials')`);
  await db.execute(sql`
    INSERT INTO property_evidence (id,property_id,claim,file_key,status,reviewed_at)
    VALUES ('e_scope','p1','backup_power_scope','k','approved', now() - interval '5 days'),
           ('e_kind','p1','backup_power_kind','k','approved', now() - interval '5 days')`);
});

describe("updateClaims", () => {
  it("writes the new values", async () => {
    await updateClaims("p1", { backupPowerHours: 8 });
    const r = await resolveResilience("p1");
    expect(r.backupPowerHours).toEqual({ state: "claimed", value: 8 });
  });

  // THE rule of this subsystem. Without it the badge is trivially farmable:
  // claim something modest, get it verified, then quietly edit it upward.
  it("supersedes the evidence for a claim whose value changed", async () => {
    const { supersededClaims } = await updateClaims("p1", { backupPowerScope: "whole_property" });
    expect(supersededClaims).toEqual(["backup_power_scope"]);
    expect((await one<StatusRow>(sql`SELECT status FROM property_evidence WHERE id='e_scope'`)).status)
      .toBe("superseded");
    const r = await resolveResilience("p1");
    expect(r.backupPowerScope).toEqual({ state: "claimed", value: "whole_property" });
  });

  it("leaves the evidence for claims that did not change", async () => {
    await updateClaims("p1", { backupPowerScope: "whole_property" });
    expect((await one<StatusRow>(sql`SELECT status FROM property_evidence WHERE id='e_kind'`)).status)
      .toBe("approved");
    const r = await resolveResilience("p1");
    expect(r.backupPowerKind.state).toBe("verified");
  });

  // Review Focus 3: saving a form without touching the power fields must not
  // cost the host their badge.
  it("writing a claim's existing value changes nothing", async () => {
    const { supersededClaims } = await updateClaims("p1", { backupPowerScope: "essentials" });
    expect(supersededClaims).toEqual([]);
    const r = await resolveResilience("p1");
    expect(r.backupPowerScope.state).toBe("verified");
  });

  it("clearing a claim to null supersedes its evidence too", async () => {
    const { supersededClaims } = await updateClaims("p1", { backupPowerScope: null });
    expect(supersededClaims).toEqual(["backup_power_scope"]);
    const r = await resolveResilience("p1");
    expect(r.backupPowerScope).toEqual({ state: "absent", value: null });
  });

  it("keeps a superseded row rather than deleting it, as a record of what was proven", async () => {
    await updateClaims("p1", { backupPowerScope: "whole_property" });
    const row = await one<{ reviewed_at: Date | null }>(
      sql`SELECT reviewed_at FROM property_evidence WHERE id='e_scope'`);
    expect(row.reviewed_at).not.toBeNull();
  });

  it("validates before writing anything", async () => {
    await expect(updateClaims("p1", { backupPowerKind: "magic" as never })).rejects.toThrow(ClaimError);
    const r = await resolveResilience("p1");
    expect(r.backupPowerKind).toEqual({ state: "verified", value: "inverter" });
  });

  it("refuses an unknown property", async () => {
    await expect(updateClaims("nope", { backupPowerHours: 4 })).rejects.toThrow();
  });

  it("does nothing at all when given no claims", async () => {
    const { supersededClaims } = await updateClaims("p1", {});
    expect(supersededClaims).toEqual([]);
    const r = await resolveResilience("p1");
    expect(r.backupPowerScope.state).toBe("verified");
  });

  it("supersedes several claims at once when several changed", async () => {
    const { supersededClaims } = await updateClaims("p1", {
      backupPowerScope: "whole_property", backupPowerKind: "solar",
    });
    expect(supersededClaims.sort()).toEqual(["backup_power_kind", "backup_power_scope"]);
  });
  it("treats an undefined-valued key as not provided, not as a clear", async () => {
    const { supersededClaims } = await updateClaims("p1", {
      backupPowerScope: undefined, backupPowerHours: 8,
    });
    // hours genuinely changed (null to 8); the scope must not be reported.
    expect(supersededClaims).toEqual(["backup_power_hours"]);
    const r = await resolveResilience("p1");
    expect(r.backupPowerScope).toEqual({ state: "verified", value: "essentials" });
    expect(r.backupPowerHours).toEqual({ state: "claimed", value: 8 });
  });

  it("refuses an unknown key before writing anything", async () => {
    await expect(
      updateClaims("p1", { backupPowerHours: 8, constructor: 1 } as never),
    ).rejects.toThrow(ClaimError);
    const r = await resolveResilience("p1");
    expect(r.backupPowerHours).toEqual({ state: "absent", value: null });
  });

  // Editing a claim while its photo is still pending must not let the old
  // photo later verify the new value.
  it("supersedes pending evidence too, so it can no longer be approved", async () => {
    await db.execute(sql`DELETE FROM property_evidence`);
    const { evidenceId } = await submitEvidence({
      propertyId: "p1", claim: "backup_power_scope", fileKey: "photo-essentials",
    });
    const { supersededClaims } = await updateClaims("p1", { backupPowerScope: "whole_property" });
    expect(supersededClaims).toEqual(["backup_power_scope"]);
    const row = await one<{ status: string; reviewed_at: Date | null }>(
      sql`SELECT status, reviewed_at FROM property_evidence WHERE id=${evidenceId}`);
    expect(row.status).toBe("superseded");
    expect(row.reviewed_at).not.toBeNull();
    await expect(approveEvidence(evidenceId, "owner")).rejects.toThrow(EvidenceError);
    const r = await resolveResilience("p1");
    expect(r.backupPowerScope).toEqual({ state: "claimed", value: "whole_property" });
  });

  it("keeps an approved row's original approval time when superseding it", async () => {
    const before = await one<{ reviewed_at: Date }>(
      sql`SELECT reviewed_at FROM property_evidence WHERE id='e_scope'`);
    await updateClaims("p1", { backupPowerScope: "whole_property" });
    const after = await one<{ reviewed_at: Date }>(
      sql`SELECT reviewed_at FROM property_evidence WHERE id='e_scope'`);
    expect(new Date(after.reviewed_at).getTime()).toBe(new Date(before.reviewed_at).getTime());
  });
});
