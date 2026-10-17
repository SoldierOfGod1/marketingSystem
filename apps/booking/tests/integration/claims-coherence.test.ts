// A listing cannot say it has no backup power and also say it has some.
import { describe, it, expect, beforeEach } from "vitest";
import { db, sql } from "../../src/db/client";
import { sqlState } from "../../src/db/errors";
import { updateClaims, resolveResilience } from "../../src/domain/claims";
import { ClaimError, validateClaims } from "../../src/domain/resilience";

const insertProperty = (id: string, kind: string | null, scope: string | null, router: boolean | null) =>
  db.execute(sql`
    INSERT INTO properties (id,host_id,name,suburb,base_rate_cents,max_guests,
                            backup_power_kind,backup_power_scope,router_on_backup)
    VALUES (${id},'h1','Cottage','Ballito',85000,4,${kind},${scope},${router})`);

beforeEach(async () => {
  await db.execute(sql`DELETE FROM property_evidence`);
  await db.execute(sql`DELETE FROM payouts`);
  await db.execute(sql`DELETE FROM payments`);
  await db.execute(sql`DELETE FROM bookings`);
  await db.execute(sql`DELETE FROM properties`);
  await db.execute(sql`DELETE FROM hosts`);
  await db.execute(sql`INSERT INTO hosts (id,name,email) VALUES ('h1','Host','h@x.co.za')`);
});

describe("backup power coherence: application", () => {
  it("validateClaims refuses none + whole_property", () => {
    expect(() => validateClaims({ backupPowerKind: "none", backupPowerScope: "whole_property" }))
      .toThrow(ClaimError);
  });

  it("validateClaims refuses none + essentials, and none + router on backup", () => {
    expect(() => validateClaims({ backupPowerKind: "none", backupPowerScope: "essentials" })).toThrow(ClaimError);
    expect(() => validateClaims({ backupPowerKind: "none", routerOnBackup: true })).toThrow(ClaimError);
  });

  it("updateClaims refuses the incoherent combination with a ClaimError", async () => {
    await insertProperty("p1", null, null, null);
    await expect(updateClaims("p1", {
      backupPowerKind: "none", backupPowerScope: "whole_property", routerOnBackup: true,
    })).rejects.toBeInstanceOf(ClaimError);
  });

  // validateClaims sees only the fields being written, so this slips past it.
  it("refuses kind = none on a property that already claims whole-property scope", async () => {
    await insertProperty("p1", "solar", "whole_property", null);
    await expect(updateClaims("p1", { backupPowerKind: "none" })).rejects.toBeInstanceOf(ClaimError);
    expect((await resolveResilience("p1")).backupPowerKind.value).toBe("solar");
  });

  it("refuses a scope edit on a property that already says kind = none", async () => {
    await insertProperty("p1", "none", null, null);
    await expect(updateClaims("p1", { backupPowerScope: "essentials" })).rejects.toBeInstanceOf(ClaimError);
  });

  it("refuses router on backup on a property that already says kind = none", async () => {
    await insertProperty("p1", "none", null, null);
    await expect(updateClaims("p1", { routerOnBackup: true })).rejects.toBeInstanceOf(ClaimError);
  });

  it("accepts kind = none together with scope = none in one edit", async () => {
    await insertProperty("p1", "solar", "whole_property", true);
    await updateClaims("p1", { backupPowerKind: "none", backupPowerScope: "none", routerOnBackup: false });
    const r = await resolveResilience("p1");
    expect(r.backupPowerKind.value).toBe("none");
    expect(r.backupPowerScope.value).toBe("none");
  });

  it("accepts kind = none when scope is unstated", async () => {
    await insertProperty("p1", null, null, null);
    await updateClaims("p1", { backupPowerKind: "none" });
    expect((await resolveResilience("p1")).backupPowerKind.value).toBe("none");
  });

  it("accepts kind = none once the contradicting scope is cleared in the same edit", async () => {
    await insertProperty("p1", "solar", "whole_property", null);
    await updateClaims("p1", { backupPowerKind: "none", backupPowerScope: null });
    expect((await resolveResilience("p1")).backupPowerScope.state).toBe("absent");
  });
});

describe("backup power coherence: database", () => {
  it.each([
    ["none", "whole_property", null],
    ["none", "essentials", null],
    ["none", null, true],
    ["none", "none", true],
  ] as const)("refuses kind=%s scope=%s router=%s if inserted directly", async (kind, scope, router) => {
    const err = await insertProperty("bad", kind, scope, router).catch((e: unknown) => e);
    expect(sqlState(err)).toBe("23514");
  });

  // The NULL behaviour of the CHECK: an unstated field is unconstrained.
  it.each([
    ["none", "none", null],
    ["none", null, null],
    ["none", "none", false],
    [null, "whole_property", true],
    ["inverter", "whole_property", true],
  ] as const)("accepts kind=%s scope=%s router=%s", async (kind, scope, router) => {
    await insertProperty("ok", kind, scope, router);
    const rows = (await db.execute(sql`SELECT id FROM properties WHERE id='ok'`)) as unknown as unknown[];
    expect(rows).toHaveLength(1);
  });

  it("refuses a direct UPDATE that makes an existing listing incoherent", async () => {
    await insertProperty("p1", "solar", "whole_property", null);
    const err = await db.execute(sql`UPDATE properties SET backup_power_kind='none' WHERE id='p1'`)
      .catch((e: unknown) => e);
    expect(sqlState(err)).toBe("23514");
  });
});
