// tests/integration/evidence.test.ts
import { describe, it, expect, beforeEach } from "vitest";
import { db, sql } from "../../src/db/client";
import { submitEvidence, approveEvidence, rejectEvidence, EvidenceError } from "../../src/domain/evidence";
import { ClaimError } from "../../src/domain/resilience";

type EvidenceRow = { status: string; reviewed_at: Date | null; reviewed_by: string | null; reject_reason: string | null };

async function one<T>(query: ReturnType<typeof sql>): Promise<T> {
  const row = (await db.execute(query) as unknown as T[])[0];
  if (row === undefined) throw new Error("expected a row, got none");
  return row;
}

const read = (id: string) =>
  one<EvidenceRow>(sql`SELECT status, reviewed_at, reviewed_by, reject_reason FROM property_evidence WHERE id=${id}`);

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

describe("submitEvidence", () => {
  it("records a pending row", async () => {
    const { evidenceId } = await submitEvidence({
      propertyId: "p1", claim: "backup_power_kind", fileKey: "uploads/inverter.jpg",
    });
    const row = await read(evidenceId);
    expect(row.status).toBe("pending");
    expect(row.reviewed_at).toBeNull();
  });

  it("refuses a claim a photograph cannot prove", async () => {
    await expect(submitEvidence({
      propertyId: "p1", claim: "backup_power_hours", fileKey: "k",
    })).rejects.toThrow(ClaimError);
  });

  it("refuses an unknown claim name", async () => {
    await expect(submitEvidence({ propertyId: "p1", claim: "moon_phase", fileKey: "k" }))
      .rejects.toThrow(ClaimError);
  });

  it("refuses a blank file key", async () => {
    await expect(submitEvidence({ propertyId: "p1", claim: "router_on_backup", fileKey: "   " }))
      .rejects.toThrow(EvidenceError);
  });

  it("refuses an unknown property with a named error, not a foreign key crash", async () => {
    await expect(submitEvidence({ propertyId: "nope", claim: "router_on_backup", fileKey: "k" }))
      .rejects.toThrow(EvidenceError);
  });
});

describe("approveEvidence", () => {
  it("approves a pending row and records who and when", async () => {
    const { evidenceId } = await submitEvidence({ propertyId: "p1", claim: "router_on_backup", fileKey: "k" });
    await approveEvidence(evidenceId, "baptista");
    const row = await read(evidenceId);
    expect(row.status).toBe("approved");
    expect(row.reviewed_by).toBe("baptista");
    expect(row.reviewed_at).not.toBeNull();
  });

  // Review Focus 1: re-approving would move reviewed_at forward and resurrect a
  // stale badge with no new proof. That is badge farming, and it must be refused.
  it("refuses to approve a row that has already been reviewed", async () => {
    const { evidenceId } = await submitEvidence({ propertyId: "p1", claim: "router_on_backup", fileKey: "k" });
    await approveEvidence(evidenceId, "baptista");
    const before = await read(evidenceId);
    await expect(approveEvidence(evidenceId, "baptista")).rejects.toThrow(EvidenceError);
    const after = await read(evidenceId);
    expect(after.reviewed_at).toEqual(before.reviewed_at);
  });

  it("refuses to approve a rejected row", async () => {
    const { evidenceId } = await submitEvidence({ propertyId: "p1", claim: "router_on_backup", fileKey: "k" });
    await rejectEvidence(evidenceId, "baptista", "photo shows a UPS");
    await expect(approveEvidence(evidenceId, "baptista")).rejects.toThrow(EvidenceError);
  });

  it("refuses an evidence id that does not exist", async () => {
    await expect(approveEvidence("nope", "baptista")).rejects.toThrow(EvidenceError);
  });
});

describe("rejectEvidence", () => {
  it("rejects with a reason the host can act on", async () => {
    const { evidenceId } = await submitEvidence({ propertyId: "p1", claim: "router_on_backup", fileKey: "k" });
    await rejectEvidence(evidenceId, "baptista", "router is not plugged into the inverter");
    const row = await read(evidenceId);
    expect(row.status).toBe("rejected");
    expect(row.reject_reason).toMatch(/inverter/);
  });

  it("refuses a blank reason", async () => {
    const { evidenceId } = await submitEvidence({ propertyId: "p1", claim: "router_on_backup", fileKey: "k" });
    await expect(rejectEvidence(evidenceId, "baptista", "  ")).rejects.toThrow(EvidenceError);
  });

  it("refuses to reject a row that has already been reviewed", async () => {
    const { evidenceId } = await submitEvidence({ propertyId: "p1", claim: "router_on_backup", fileKey: "k" });
    await approveEvidence(evidenceId, "baptista");
    await expect(rejectEvidence(evidenceId, "baptista", "changed my mind")).rejects.toThrow(EvidenceError);
  });
});

describe("submitEvidence unknown-claim messages", () => {
  it("explains battery runtime only for backup_power_hours", async () => {
    await expect(submitEvidence({ propertyId: "p1", claim: "backup_power_hours", fileKey: "k" }))
      .rejects.toThrow(/how long it lasts/);
  });

  it("tells a typo it is an unknown claim and lists the real ones", async () => {
    const err = await submitEvidence({ propertyId: "p1", claim: "backup_power_kidn", fileKey: "k" })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ClaimError);
    expect((err as Error).message).toMatch(/unknown claim "backup_power_kidn"/);
    expect((err as Error).message).toMatch(/backup_power_kind/);
    expect((err as Error).message).not.toMatch(/how long it lasts/);
  });
});

