// tests/domain/resilience.test.ts
import { describe, it, expect } from "vitest";
import {
  ClaimError, validateClaims, scopeAtLeast, isVerifiableClaim,
  RESILIENCE_FRESHNESS_DAYS, freshnessCutoff, CLAIM_COLUMNS, readFreshnessDays,
} from "../../src/domain/resilience";

describe("validateClaims", () => {
  it("passes a valid set through unchanged", () => {
    const claims = { backupPowerKind: "inverter" as const, backupPowerHours: 6 };
    expect(validateClaims(claims)).toEqual(claims);
  });

  it("accepts null, which means the host is clearing the claim", () => {
    expect(validateClaims({ routerOnBackup: null })).toEqual({ routerOnBackup: null });
  });

  it("keeps false distinct from null and from absent", () => {
    expect(validateClaims({ securityGated: false })).toEqual({ securityGated: false });
    expect(validateClaims({})).toEqual({});
  });

  it("refuses an unknown backup power kind, naming the allowed values", () => {
    expect(() => validateClaims({ backupPowerKind: "magic" as never }))
      .toThrow(/backupPowerKind.*inverter/s);
  });

  it("refuses a runtime outside 1 to 48 hours", () => {
    expect(() => validateClaims({ backupPowerHours: 0 })).toThrow(ClaimError);
    expect(() => validateClaims({ backupPowerHours: 49 })).toThrow(ClaimError);
    expect(() => validateClaims({ backupPowerHours: 6.5 })).toThrow(ClaimError);
    expect(() => validateClaims({ backupPowerHours: Number.NaN })).toThrow(ClaimError);
  });

  it("refuses a fibre speed outside 1 to 10000", () => {
    expect(() => validateClaims({ fibreDownMbps: 0 })).toThrow(ClaimError);
    expect(() => validateClaims({ fibreDownMbps: 10001 })).toThrow(ClaimError);
  });

  it("refuses a non-boolean for a boolean claim", () => {
    expect(() => validateClaims({ routerOnBackup: "yes" as never })).toThrow(ClaimError);
  });
});

describe("scopeAtLeast", () => {
  it("orders none below essentials below whole_property", () => {
    expect(scopeAtLeast("whole_property", "essentials")).toBe(true);
    expect(scopeAtLeast("essentials", "essentials")).toBe(true);
    expect(scopeAtLeast("essentials", "whole_property")).toBe(false);
    expect(scopeAtLeast("none", "essentials")).toBe(false);
  });

  it("treats an unstated scope as not meeting any minimum", () => {
    expect(scopeAtLeast(null, "essentials")).toBe(false);
  });
});

describe("verifiable claims", () => {
  it("does not include backup_power_hours, which a photograph cannot prove", () => {
    expect(isVerifiableClaim("backup_power_hours")).toBe(false);
    expect(isVerifiableClaim("backup_power_kind")).toBe(true);
  });

  it("maps every claim field to a database column", () => {
    for (const column of Object.values(CLAIM_COLUMNS)) {
      expect(column).toMatch(/^[a-z_]+$/);
    }
  });
});

describe("freshness", () => {
  it("defaults to 180 days when the environment does not set it", () => {
    if (process.env.RESILIENCE_FRESHNESS_DAYS === undefined) {
      expect(RESILIENCE_FRESHNESS_DAYS).toBe(180);
    } else {
      expect(RESILIENCE_FRESHNESS_DAYS).toBe(readFreshnessDays(process.env.RESILIENCE_FRESHNESS_DAYS));
    }
  });

  it.each(["", "1.5", "-5", "abc", "0", "3651", "1e2", "12345678901234567890"])(
    "refuses %j, naming the variable",
    (raw) => {
      expect(() => readFreshnessDays(raw)).toThrow(/RESILIENCE_FRESHNESS_DAYS/);
    },
  );

  it.each([
    ["1", 1],
    ["180", 180],
    ["3650", 3650],
    [undefined, 180],
  ] as const)("reads %j as %i days", (raw, expected) => {
    expect(readFreshnessDays(raw)).toBe(expected);
  });

  it("puts the cutoff that many days before now", () => {
    const now = new Date("2026-10-17T12:00:00Z");
    const cutoff = freshnessCutoff(now);
    const days = (now.getTime() - cutoff.getTime()) / 86_400_000;
    expect(days).toBe(RESILIENCE_FRESHNESS_DAYS);
  });
});
