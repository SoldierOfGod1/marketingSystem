# ExpressBNB Resilience Claims Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make South African backup power, connectivity and security into structured, filterable property facts that can be verified from evidence — the one search no competitor can answer.

**Architecture:** Claims live as typed, nullable columns on `properties` so filters are plain indexed SQL with `CHECK`-constrained values. Evidence and the owner's approve/reject decision live in a separate `property_evidence` table. Verification is **derived** from the newest approved evidence, never stored, and a view exposes that approval time so the freshness window stays configurable in the domain.

**Tech Stack:** TypeScript, Postgres 16, `drizzle-orm/postgres-js`, vitest against a real disposable database. Extends the existing `apps/booking` package.

**Spec:** [docs/superpowers/specs/2026-10-17-expressbnb-resilience-claims-design.md](../specs/2026-10-17-expressbnb-resilience-claims-design.md)

## Global Constraints

- **A claim is not a verification.** Three display states: `verified` (approved evidence inside the freshness window), `claimed` (stated, not proven), `absent` (never stated). A claimed value must never be presentable as verified.
- **Claim columns are nullable and the nullability is load-bearing.** `NULL` means the host never stated it; `false` means they stated it is absent. Never collapse the two.
- **`backup_power_hours` can never be verified.** The `property_evidence.claim` CHECK does not include it. A photograph proves an inverter exists, not how long it lasts.
- **Verification is derived, never denormalised.** No `verified` boolean on `properties`.
- **Editing a claim supersedes its approved evidence**, in the same transaction as the edit. Writing a claim's existing value is not an edit and must change nothing.
- **`RESILIENCE_FRESHNESS_DAYS` defaults to 180**, overridable by environment variable, validated at module load, throwing if set to anything other than a whole number of days from 1 to 3650.
- **Backup scope is ordered** `none` < `essentials` < `whole_property`. The ordering lives in one named map.
- **No HTTP, no file upload, no storage SDK.** `file_key` is an opaque string. Receiving bytes belongs to subsystem B.
- **The driver is `drizzle-orm/postgres-js`:** `db.execute` resolves to the row array directly, an `UPDATE` result carries `.count`, and `RETURNING` gives rows. Never `.rows`/`.rowCount`.
- **Postgres SQLSTATEs live at `err.cause.code`.** Use `sqlState` from `src/db/errors.ts`; never compare `err.code`.
- **`postgres-js` rejects a raw `Date` bind parameter.** Pass `value.toISOString()}::timestamptz`.
- **No `any`.** Named row types, as every file in this package now does. `tsconfig` has `noUncheckedIndexedAccess`.
- **Errors are named exported classes** that set `.name`, following `StayError` and `QuoteError`. No silent no-ops.
- **`0001_initial.sql` is amended in place**, not supplemented with `0002`. Nothing is deployed, there is no migration runner, and `README.md` already documents the rebuild. Rebuild a disposable database with `DROP SCHEMA public CASCADE; CREATE SCHEMA public;` then re-apply the file.

## Review Focus

1. **Re-approving an already-reviewed evidence row** would move `reviewed_at` forward and resurrect a stale badge with no new proof — badge farming. Approval must only act on a `pending` row. *(Task 3)*
2. **Two approved rows for one claim:** the newest approval must decide, so an older approval cannot revive a badge the newest one let go stale. *(Task 4)*
3. **A claim edited and then edited back** must behave correctly — a real change supersedes, writing the existing value does not, or hosts lose badges by saving a form. *(Task 5)*
4. **`verifiedOnly` must exclude an absent claim as well as a merely claimed one.** A property that never mentioned power must not appear in a verified-power search. *(Task 6)*
5. **The freshness boundary itself:** an approval exactly at the window edge must resolve one way deliberately, not by accident of `>` versus `>=`. *(Task 4)*

---

### Task 1: Schema — claim columns, the evidence table, and the approval view

**Files:**
- Modify: `apps/booking/src/db/migrations/0001_initial.sql`
- Modify: `apps/booking/tests/guard.ts` (message only — it names the tables the suite deletes)
- Test: `apps/booking/tests/integration/resilience-schema.test.ts`

**Interfaces:**
- Consumes: the existing `properties` table
- Produces: nine nullable claim columns on `properties`; the `property_evidence` table; the `property_claim_approval` view exposing `(property_id, claim, approved_at)`

- [ ] **Step 1: Write the failing test**

```ts
// tests/integration/resilience-schema.test.ts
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
```

- [ ] **Step 2: Run it and watch it fail**

Run: from `apps/booking`, `npx vitest run tests/integration/resilience-schema.test.ts`
Expected: FAIL — relation `property_evidence` does not exist

- [ ] **Step 3: Add the claim columns to `CREATE TABLE properties`**

Insert these lines into the existing `CREATE TABLE properties` statement, after `active` and before `created_at`:

```sql
  -- Resilience claims. Every one is NULLABLE and that is load-bearing: NULL
  -- means the host never stated it, false means they stated it is absent.
  -- Collapsing those would make "no electric fence" indistinguishable from
  -- "did not say", and the Absent display state unimplementable.
  backup_power_kind       TEXT CHECK (backup_power_kind IN ('none','inverter','solar','generator')),
  backup_power_scope      TEXT CHECK (backup_power_scope IN ('none','essentials','whole_property')),
  -- The host's estimate at normal use. Never verifiable: see property_evidence.
  backup_power_hours      INTEGER CHECK (backup_power_hours BETWEEN 1 AND 48),
  fibre_down_mbps         INTEGER CHECK (fibre_down_mbps BETWEEN 1 AND 10000),
  router_on_backup        BOOLEAN,
  security_armed_response BOOLEAN,
  security_electric_fence BOOLEAN,
  security_gated          BOOLEAN,
  security_secure_parking BOOLEAN,
```

- [ ] **Step 4: Add the evidence table and the approval view**

Append to `0001_initial.sql`, after the existing tables:

```sql
CREATE TABLE property_evidence (
  id            TEXT PRIMARY KEY,
  property_id   TEXT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  -- Only claims a photograph can honestly prove. backup_power_hours is absent
  -- deliberately: a photo shows that an inverter exists and how it is wired,
  -- never how long it lasts. Enforced here so no caller can bypass it.
  claim         TEXT NOT NULL CHECK (claim IN (
                  'backup_power_kind','backup_power_scope','fibre_down_mbps','router_on_backup',
                  'security_armed_response','security_electric_fence',
                  'security_gated','security_secure_parking')),
  -- An opaque reference. This subsystem never receives bytes.
  file_key      TEXT NOT NULL CHECK (length(trim(file_key)) > 0),
  note          TEXT,
  status        TEXT NOT NULL CHECK (status IN ('pending','approved','rejected','superseded')),
  submitted_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  reviewed_at   TIMESTAMPTZ,
  reviewed_by   TEXT,
  reject_reason TEXT,
  -- Pending has no review; everything else has exactly one.
  CHECK ((status = 'pending') = (reviewed_at IS NULL)),
  -- A rejection must say why, or the host cannot fix it.
  CHECK (status <> 'rejected' OR (reject_reason IS NOT NULL AND length(trim(reject_reason)) > 0))
);

CREATE INDEX idx_evidence_property_claim ON property_evidence (property_id, claim, status);

-- The newest approval per claim. max() is what makes an older approval unable
-- to revive a badge the newest one let go stale.
--
-- Freshness is NOT applied here: the domain owns RESILIENCE_FRESHNESS_DAYS and
-- passes a cutoff, so the window stays configurable in one place rather than
-- frozen into an interval in this file.
CREATE VIEW property_claim_approval AS
SELECT property_id, claim, max(reviewed_at) AS approved_at
  FROM property_evidence
 WHERE status = 'approved'
 GROUP BY property_id, claim;
```

- [ ] **Step 5: Update the guard's message**

In `apps/booking/tests/guard.ts`, the refusal message lists the tables the suite empties. Add `property_evidence` to both places it enumerates them, so the warning stays true.

- [ ] **Step 6: Rebuild the disposable database and run the tests**

```bash
psql "$DATABASE_URL" -c "DROP SCHEMA public CASCADE; CREATE SCHEMA public;"
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f src/db/migrations/0001_initial.sql
npx vitest run tests/integration/resilience-schema.test.ts
```

Expected: 10 passed. Then `npm test` — every existing test must still pass, since all new columns are nullable.

- [ ] **Step 7: Commit**

```bash
git add apps/booking/src/db/migrations/0001_initial.sql apps/booking/tests/guard.ts apps/booking/tests/integration/resilience-schema.test.ts
git commit -m "feat(booking): resilience claims in the schema, with evidence the database can police"
```

---

### Task 2: Claim values, ordering, and the freshness window

**Files:**
- Create: `apps/booking/src/domain/resilience.ts`
- Test: `apps/booking/tests/domain/resilience.test.ts`

**Interfaces:**
- Consumes: nothing
- Produces:
  `class ClaimError extends Error`,
  `BACKUP_POWER_KINDS`, `BACKUP_POWER_SCOPES`, `VERIFIABLE_CLAIMS` (readonly tuples),
  `type BackupPowerKind`, `type BackupPowerScope`, `type VerifiableClaim`,
  `type ResilienceClaims = { backupPowerKind?: BackupPowerKind | null; backupPowerScope?: BackupPowerScope | null; backupPowerHours?: number | null; fibreDownMbps?: number | null; routerOnBackup?: boolean | null; securityArmedResponse?: boolean | null; securityElectricFence?: boolean | null; securityGated?: boolean | null; securitySecureParking?: boolean | null }`,
  `validateClaims(input: ResilienceClaims): ResilienceClaims`,
  `SCOPES_AT_LEAST: Record<BackupPowerScope, readonly BackupPowerScope[]>` (which scopes satisfy a minimum, derived from one rank map — search uses this to build a SQL `= ANY(...)`),
  `scopeAtLeast(actual: BackupPowerScope | null, minimum: BackupPowerScope): boolean`,
  `isVerifiableClaim(name: string): name is VerifiableClaim`,
  `RESILIENCE_FRESHNESS_DAYS`, `freshnessCutoff(now?: Date): Date`,
  `CLAIM_COLUMNS: Record<keyof ResilienceClaims, string>` mapping each field to its database column

- [ ] **Step 1: Write the failing test**

```ts
// tests/domain/resilience.test.ts
import { describe, it, expect } from "vitest";
import {
  ClaimError, validateClaims, scopeAtLeast, isVerifiableClaim,
  RESILIENCE_FRESHNESS_DAYS, freshnessCutoff, CLAIM_COLUMNS,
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
  it("defaults to 180 days", () => {
    expect(RESILIENCE_FRESHNESS_DAYS).toBe(180);
  });

  it("puts the cutoff that many days before now", () => {
    const now = new Date("2026-10-17T12:00:00Z");
    const cutoff = freshnessCutoff(now);
    const days = (now.getTime() - cutoff.getTime()) / 86_400_000;
    expect(days).toBe(RESILIENCE_FRESHNESS_DAYS);
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run tests/domain/resilience.test.ts`
Expected: FAIL — cannot find module resilience

- [ ] **Step 3: Implement**

```ts
// src/domain/resilience.ts

export class ClaimError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ClaimError";
  }
}

export const BACKUP_POWER_KINDS = ["none", "inverter", "solar", "generator"] as const;
export type BackupPowerKind = (typeof BACKUP_POWER_KINDS)[number];

export const BACKUP_POWER_SCOPES = ["none", "essentials", "whole_property"] as const;
export type BackupPowerScope = (typeof BACKUP_POWER_SCOPES)[number];

/**
 * none < essentials < whole_property, so a guest filtering for "essentials"
 * also gets whole-property places. One map, so no comparison anywhere else has
 * to know the order.
 */
const SCOPE_RANK: Record<BackupPowerScope, number> = {
  none: 0,
  essentials: 1,
  whole_property: 2,
};

/**
 * Which scopes satisfy a given minimum, derived from the one rank map above so
 * the ordering is never written down twice. Search needs this set form to build
 * a SQL `= ANY(...)`; nothing else may re-express the ordering.
 */
export const SCOPES_AT_LEAST: Record<BackupPowerScope, readonly BackupPowerScope[]> =
  Object.fromEntries(
    BACKUP_POWER_SCOPES.map((minimum) => [
      minimum,
      BACKUP_POWER_SCOPES.filter((candidate) => SCOPE_RANK[candidate] >= SCOPE_RANK[minimum]),
    ]),
  ) as Record<BackupPowerScope, readonly BackupPowerScope[]>;

export function scopeAtLeast(actual: BackupPowerScope | null, minimum: BackupPowerScope): boolean {
  if (actual === null) return false;
  return SCOPES_AT_LEAST[minimum].includes(actual);
}

/**
 * The claims a photograph can honestly prove. backup_power_hours is absent on
 * purpose and the database CHECK agrees: a photo shows an inverter, not how
 * long it carries the house.
 */
export const VERIFIABLE_CLAIMS = [
  "backup_power_kind", "backup_power_scope", "fibre_down_mbps", "router_on_backup",
  "security_armed_response", "security_electric_fence", "security_gated", "security_secure_parking",
] as const;
export type VerifiableClaim = (typeof VERIFIABLE_CLAIMS)[number];

export function isVerifiableClaim(name: string): name is VerifiableClaim {
  return (VERIFIABLE_CLAIMS as readonly string[]).includes(name);
}

export type ResilienceClaims = {
  backupPowerKind?: BackupPowerKind | null;
  backupPowerScope?: BackupPowerScope | null;
  backupPowerHours?: number | null;
  fibreDownMbps?: number | null;
  routerOnBackup?: boolean | null;
  securityArmedResponse?: boolean | null;
  securityElectricFence?: boolean | null;
  securityGated?: boolean | null;
  securitySecureParking?: boolean | null;
};

/** Each claim field and the column it is stored in. */
export const CLAIM_COLUMNS: Record<keyof ResilienceClaims, string> = {
  backupPowerKind: "backup_power_kind",
  backupPowerScope: "backup_power_scope",
  backupPowerHours: "backup_power_hours",
  fibreDownMbps: "fibre_down_mbps",
  routerOnBackup: "router_on_backup",
  securityArmedResponse: "security_armed_response",
  securityElectricFence: "security_electric_fence",
  securityGated: "security_gated",
  securitySecureParking: "security_secure_parking",
};

const BOOLEAN_CLAIMS = [
  "routerOnBackup", "securityArmedResponse", "securityElectricFence",
  "securityGated", "securitySecureParking",
] as const;

function requireOneOf(field: string, value: unknown, allowed: readonly string[]): void {
  if (typeof value !== "string" || !allowed.includes(value)) {
    throw new ClaimError(`${field} must be one of ${allowed.join(", ")}, got ${JSON.stringify(value)}`);
  }
}

function requireWholeNumberInRange(field: string, value: unknown, min: number, max: number): void {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new ClaimError(
      `${field} must be a whole number from ${min} to ${max}, got ${JSON.stringify(value)}`,
    );
  }
}

/**
 * Validates a partial set of claims. A field that is absent is left alone; a
 * field set to null clears the claim. Both differ from false, which states the
 * thing is absent — that distinction is the whole basis of the three display
 * states, so it is never normalised away here.
 */
export function validateClaims(input: ResilienceClaims): ResilienceClaims {
  if (input.backupPowerKind !== undefined && input.backupPowerKind !== null) {
    requireOneOf("backupPowerKind", input.backupPowerKind, BACKUP_POWER_KINDS);
  }
  if (input.backupPowerScope !== undefined && input.backupPowerScope !== null) {
    requireOneOf("backupPowerScope", input.backupPowerScope, BACKUP_POWER_SCOPES);
  }
  if (input.backupPowerHours !== undefined && input.backupPowerHours !== null) {
    requireWholeNumberInRange("backupPowerHours", input.backupPowerHours, 1, 48);
  }
  if (input.fibreDownMbps !== undefined && input.fibreDownMbps !== null) {
    requireWholeNumberInRange("fibreDownMbps", input.fibreDownMbps, 1, 10000);
  }
  for (const field of BOOLEAN_CLAIMS) {
    const value = input[field];
    if (value !== undefined && value !== null && typeof value !== "boolean") {
      throw new ClaimError(`${field} must be true or false, got ${JSON.stringify(value)}`);
    }
  }
  return input;
}

const DEFAULT_FRESHNESS_DAYS = 180;

function readFreshnessDays(raw: string | undefined): number {
  if (raw === undefined) return DEFAULT_FRESHNESS_DAYS;
  const days = Number(raw);
  if (!/^\d+$/.test(raw.trim()) || !Number.isSafeInteger(days) || days < 1 || days > 3650) {
    throw new Error(
      `RESILIENCE_FRESHNESS_DAYS must be a whole number of days from 1 to 3650, got "${raw}"`,
    );
  }
  return days;
}

// Evaluated at import so a misconfigured environment fails at startup.
/**
 * How long an approved verification counts for. Batteries age and equipment
 * fails, so a verification from two years ago means little; 90 days would be
 * more honest but would nag hosts into ignoring it. 180 days, pending the
 * owner's confirmation.
 */
export const RESILIENCE_FRESHNESS_DAYS = readFreshnessDays(process.env.RESILIENCE_FRESHNESS_DAYS);

export function freshnessCutoff(now: Date = new Date()): Date {
  return new Date(now.getTime() - RESILIENCE_FRESHNESS_DAYS * 86_400_000);
}
```

- [ ] **Step 4: Run and verify**

Run: `npx vitest run tests/domain/resilience.test.ts`
Expected: 13 passed

- [ ] **Step 5: Commit**

```bash
git add apps/booking/src/domain/resilience.ts apps/booking/tests/domain/resilience.test.ts
git commit -m "feat(booking): claim values, the scope ordering, and how long a verification lasts"
```

---

### Task 3: Evidence lifecycle — submit, approve, reject

**Files:**
- Create: `apps/booking/src/domain/evidence.ts`
- Test: `apps/booking/tests/integration/evidence.test.ts`

**Interfaces:**
- Consumes: `isVerifiableClaim`, `ClaimError` (Task 2); `db`, `sql`; `sqlState` from `src/db/errors.ts`
- Produces:
  `class EvidenceError extends Error`,
  `submitEvidence(input: { propertyId: string; claim: string; fileKey: string; note?: string }): Promise<{ evidenceId: string }>`,
  `approveEvidence(evidenceId: string, reviewedBy: string): Promise<void>`,
  `rejectEvidence(evidenceId: string, reviewedBy: string, reason: string): Promise<void>`

- [ ] **Step 1: Write the failing test**

```ts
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
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run tests/integration/evidence.test.ts`
Expected: FAIL — cannot find module evidence

- [ ] **Step 3: Implement**

```ts
// src/domain/evidence.ts
import { randomUUID } from "node:crypto";
import { db, sql } from "../db/client";
import { sqlState } from "../db/errors";
import { ClaimError, isVerifiableClaim } from "./resilience";

export class EvidenceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EvidenceError";
  }
}

type IdRow = { id: string };

export async function submitEvidence(input: {
  propertyId: string;
  claim: string;
  fileKey: string;
  note?: string;
}): Promise<{ evidenceId: string }> {
  if (!isVerifiableClaim(input.claim)) {
    throw new ClaimError(
      `${input.claim} cannot be verified from evidence. A photograph proves an inverter ` +
        `exists, not how long it lasts.`,
    );
  }
  if (input.fileKey.trim() === "") {
    throw new EvidenceError("fileKey must not be blank");
  }

  const evidenceId = randomUUID();
  try {
    await db.execute(sql`
      INSERT INTO property_evidence (id, property_id, claim, file_key, note, status)
      VALUES (${evidenceId}, ${input.propertyId}, ${input.claim}, ${input.fileKey.trim()},
              ${input.note ?? null}, 'pending')`);
  } catch (err) {
    // 23503 is foreign_key_violation: no such property.
    if (sqlState(err) === "23503") {
      throw new EvidenceError(`no such property: ${input.propertyId}`);
    }
    throw err;
  }
  return { evidenceId };
}

/**
 * Only a pending row may be reviewed. Approving an already-reviewed row would
 * move reviewed_at forward and so resurrect a verification that had gone stale,
 * with no new proof — the cheapest way to farm a badge. The guard is in the
 * WHERE clause rather than a prior SELECT, so two concurrent reviews cannot
 * both win.
 */
export async function approveEvidence(evidenceId: string, reviewedBy: string): Promise<void> {
  const rows = (await db.execute(sql`
    UPDATE property_evidence
       SET status='approved', reviewed_at=now(), reviewed_by=${reviewedBy}
     WHERE id=${evidenceId} AND status='pending'
    RETURNING id`)) as unknown as IdRow[];
  if (rows.length === 0) throw new EvidenceError(alreadyReviewed(evidenceId));
}

export async function rejectEvidence(
  evidenceId: string,
  reviewedBy: string,
  reason: string,
): Promise<void> {
  if (reason.trim() === "") {
    throw new EvidenceError("a rejection must give a reason the host can act on");
  }
  const rows = (await db.execute(sql`
    UPDATE property_evidence
       SET status='rejected', reviewed_at=now(), reviewed_by=${reviewedBy},
           reject_reason=${reason.trim()}
     WHERE id=${evidenceId} AND status='pending'
    RETURNING id`)) as unknown as IdRow[];
  if (rows.length === 0) throw new EvidenceError(alreadyReviewed(evidenceId));
}

function alreadyReviewed(evidenceId: string): string {
  return `evidence ${evidenceId} is not pending: it does not exist, or it has already been reviewed`;
}
```

- [ ] **Step 4: Run and verify**

Run: `npx vitest run tests/integration/evidence.test.ts`
Expected: 12 passed

- [ ] **Step 5: Commit**

```bash
git add apps/booking/src/domain/evidence.ts apps/booking/tests/integration/evidence.test.ts
git commit -m "feat(booking): evidence that can be submitted once and reviewed once"
```

---

### Task 4: Resolving a claim to verified, claimed, or absent

**Files:**
- Create: `apps/booking/src/domain/claims.ts`
- Test: `apps/booking/tests/integration/claims.test.ts`

**Interfaces:**
- Consumes: `CLAIM_COLUMNS`, `freshnessCutoff`, `ResilienceClaims`, `BackupPowerKind`, `BackupPowerScope` (Task 2); `db`, `sql`
- Produces:
  `type ClaimState = "verified" | "claimed" | "absent"`,
  `type ResolvedClaim<T> = { state: ClaimState; value: T | null }`,
  `type PropertyResilience` with one `ResolvedClaim` per claim field, where `backupPowerHours` is typed `{ state: "claimed" | "absent"; value: number | null }`,
  `resolveResilience(propertyId: string, now?: Date): Promise<PropertyResilience>`,
  `class PropertyNotFoundForClaimsError extends Error`

- [ ] **Step 1: Write the failing test**

```ts
// tests/integration/claims.test.ts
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
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run tests/integration/claims.test.ts`
Expected: FAIL — cannot find module claims

- [ ] **Step 3: Implement**

```ts
// src/domain/claims.ts
import { db, sql } from "../db/client";
import {
  freshnessCutoff, type BackupPowerKind, type BackupPowerScope,
} from "./resilience";

export class PropertyNotFoundForClaimsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PropertyNotFoundForClaimsError";
  }
}

export type ClaimState = "verified" | "claimed" | "absent";

export type ResolvedClaim<T> = { state: ClaimState; value: T | null };

/** Runtime can never be verified, and the type says so. */
export type StatedClaim<T> = { state: "claimed" | "absent"; value: T | null };

export type PropertyResilience = {
  backupPowerKind: ResolvedClaim<BackupPowerKind>;
  backupPowerScope: ResolvedClaim<BackupPowerScope>;
  backupPowerHours: StatedClaim<number>;
  fibreDownMbps: ResolvedClaim<number>;
  routerOnBackup: ResolvedClaim<boolean>;
  securityArmedResponse: ResolvedClaim<boolean>;
  securityElectricFence: ResolvedClaim<boolean>;
  securityGated: ResolvedClaim<boolean>;
  securitySecureParking: ResolvedClaim<boolean>;
};

type ClaimsRow = {
  backup_power_kind: BackupPowerKind | null;
  backup_power_scope: BackupPowerScope | null;
  backup_power_hours: number | null;
  fibre_down_mbps: number | null;
  router_on_backup: boolean | null;
  security_armed_response: boolean | null;
  security_electric_fence: boolean | null;
  security_gated: boolean | null;
  security_secure_parking: boolean | null;
};

type ApprovalRow = { claim: string; approved_at: Date };

/**
 * A claim is verified only when the host stated it AND an approved piece of
 * evidence for it is inside the freshness window. A stated claim with no fresh
 * approval is `claimed`, and it must render visibly weaker than verified —
 * otherwise this is Airbnb's amenity checkbox with new labels.
 *
 * Absent is a third state, not a synonym for false: a property that never
 * mentioned an electric fence has not told us it lacks one.
 */
function resolve<T>(value: T | null, approvedAt: Date | undefined, cutoff: Date): ResolvedClaim<T> {
  if (value === null || value === undefined) return { state: "absent", value: null };
  const verified = approvedAt !== undefined && new Date(approvedAt).getTime() > cutoff.getTime();
  return { state: verified ? "verified" : "claimed", value };
}

function stated<T>(value: T | null): StatedClaim<T> {
  if (value === null || value === undefined) return { state: "absent", value: null };
  return { state: "claimed", value };
}

export async function resolveResilience(
  propertyId: string,
  now: Date = new Date(),
): Promise<PropertyResilience> {
  const claimRows = (await db.execute(sql`
    SELECT backup_power_kind, backup_power_scope, backup_power_hours, fibre_down_mbps,
           router_on_backup, security_armed_response, security_electric_fence,
           security_gated, security_secure_parking
      FROM properties WHERE id = ${propertyId}`)) as unknown as ClaimsRow[];
  const claims = claimRows[0];
  if (claims === undefined) {
    throw new PropertyNotFoundForClaimsError(`no such property: ${propertyId}`);
  }

  // The view already reduces each claim to its newest approval, so an older
  // approval cannot revive a badge the newest one let go stale.
  const approvalRows = (await db.execute(sql`
    SELECT claim, approved_at FROM property_claim_approval
     WHERE property_id = ${propertyId}`)) as unknown as ApprovalRow[];
  const approvals = new Map(approvalRows.map((r) => [r.claim, r.approved_at]));

  const cutoff = freshnessCutoff(now);
  const at = (claim: string) => approvals.get(claim);

  return {
    backupPowerKind: resolve(claims.backup_power_kind, at("backup_power_kind"), cutoff),
    backupPowerScope: resolve(claims.backup_power_scope, at("backup_power_scope"), cutoff),
    backupPowerHours: stated(claims.backup_power_hours),
    fibreDownMbps: resolve(claims.fibre_down_mbps, at("fibre_down_mbps"), cutoff),
    routerOnBackup: resolve(claims.router_on_backup, at("router_on_backup"), cutoff),
    securityArmedResponse: resolve(claims.security_armed_response, at("security_armed_response"), cutoff),
    securityElectricFence: resolve(claims.security_electric_fence, at("security_electric_fence"), cutoff),
    securityGated: resolve(claims.security_gated, at("security_gated"), cutoff),
    securitySecureParking: resolve(claims.security_secure_parking, at("security_secure_parking"), cutoff),
  };
}
```

- [ ] **Step 4: Run and verify**

Run: `npx vitest run tests/integration/claims.test.ts`
Expected: 10 passed

- [ ] **Step 5: Commit**

```bash
git add apps/booking/src/domain/claims.ts apps/booking/tests/integration/claims.test.ts
git commit -m "feat(booking): verified, claimed or absent — and never confuse the three"
```

---

### Task 5: Editing a claim supersedes the evidence that proved the old one

**Files:**
- Modify: `apps/booking/src/domain/claims.ts`
- Test: `apps/booking/tests/integration/claims-update.test.ts`

**Interfaces:**
- Consumes: `validateClaims`, `CLAIM_COLUMNS`, `ResilienceClaims` (Task 2); `resolveResilience` (Task 4)
- Produces: `updateClaims(propertyId: string, claims: ResilienceClaims): Promise<{ supersededClaims: string[] }>`

- [ ] **Step 1: Write the failing test**

```ts
// tests/integration/claims-update.test.ts
import { describe, it, expect, beforeEach } from "vitest";
import { db, sql } from "../../src/db/client";
import { updateClaims, resolveResilience } from "../../src/domain/claims";
import { ClaimError } from "../../src/domain/resilience";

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
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run tests/integration/claims-update.test.ts`
Expected: FAIL — `updateClaims` is not exported

- [ ] **Step 3: Implement — append to `src/domain/claims.ts`**

Add these imports to the top of the file: `validateClaims`, `CLAIM_COLUMNS` and `type ResilienceClaims` from `./resilience`.

```ts
/**
 * Writes claims, and supersedes the approved evidence for every claim whose
 * value actually changed — in the same transaction, so a property is never
 * briefly showing a verified badge for a value nobody proved.
 *
 * This is the load-bearing rule of the subsystem. A photograph that proved
 * "essentials" says nothing about "whole_property", so without this the badge
 * is farmable: claim something modest, get it verified, then edit it upward.
 *
 * Writing a claim's existing value is not a change. Otherwise a host saving a
 * form without touching the power fields would silently lose their badge.
 */
export async function updateClaims(
  propertyId: string,
  claims: ResilienceClaims,
): Promise<{ supersededClaims: string[] }> {
  validateClaims(claims);

  const fields = Object.keys(claims) as (keyof ResilienceClaims)[];
  if (fields.length === 0) return { supersededClaims: [] };

  return await db.transaction(async (tx) => {
    // FOR UPDATE so a concurrent edit cannot interleave between the read that
    // decides what changed and the write that acts on it.
    const currentRows = (await tx.execute(sql`
      SELECT backup_power_kind, backup_power_scope, backup_power_hours, fibre_down_mbps,
             router_on_backup, security_armed_response, security_electric_fence,
             security_gated, security_secure_parking
        FROM properties WHERE id = ${propertyId} FOR UPDATE`)) as unknown as ClaimsRow[];
    const current = currentRows[0];
    if (current === undefined) {
      throw new PropertyNotFoundForClaimsError(`no such property: ${propertyId}`);
    }

    const changed: string[] = [];
    for (const field of fields) {
      const column = CLAIM_COLUMNS[field];
      const next = claims[field] ?? null;
      const previous = (current as unknown as Record<string, unknown>)[column] ?? null;
      if (next !== previous) changed.push(column);
    }

    for (const field of fields) {
      const column = CLAIM_COLUMNS[field];
      const next = claims[field] ?? null;
      // The column name comes from CLAIM_COLUMNS, never from the caller, so
      // sql.raw here cannot carry anything a caller chose.
      await tx.execute(sql`
        UPDATE properties SET ${sql.raw(column)} = ${next} WHERE id = ${propertyId}`);
    }

    if (changed.length > 0) {
      await tx.execute(sql`
        UPDATE property_evidence SET status='superseded'
         WHERE property_id = ${propertyId}
           AND status = 'approved'
           AND claim = ANY(${changed})`);
    }

    return { supersededClaims: changed };
  });
}
```

- [ ] **Step 4: Run and verify**

Run: `npx vitest run tests/integration/claims-update.test.ts`
Expected: 10 passed. Then `npx vitest run tests/integration/claims.test.ts` to confirm Task 4 still passes.

- [ ] **Step 5: Commit**

```bash
git add apps/booking/src/domain/claims.ts apps/booking/tests/integration/claims-update.test.ts
git commit -m "feat(booking): a changed claim loses the evidence that proved the old one"
```

---

### Task 6: Search — the query no competitor can answer

**Files:**
- Create: `apps/booking/src/domain/search.ts`
- Test: `apps/booking/tests/integration/search.test.ts`

**Interfaces:**
- Consumes: `freshnessCutoff`, `SCOPES_AT_LEAST`, `BackupPowerScope` (Task 2); `validateStay` from `./dates`; `db`, `sql` (whose tag carries `sql.join` and `sql.raw`, both verified present in `drizzle-orm`)
- Produces:
  `type SearchFilters = { suburb?: string; guests?: number; checkIn?: string; checkOut?: string; minBackupScope?: BackupPowerScope; minFibreMbps?: number; routerOnBackup?: boolean; securityArmedResponse?: boolean; securityElectricFence?: boolean; securityGated?: boolean; securitySecureParking?: boolean; verifiedOnly?: boolean }`,
  `type SearchHit = { propertyId: string; name: string; suburb: string; baseRateCents: number }`,
  `searchProperties(filters: SearchFilters, now?: Date): Promise<SearchHit[]>`

- [ ] **Step 1: Write the failing test**

```ts
// tests/integration/search.test.ts
import { describe, it, expect, beforeEach } from "vitest";
import { db, sql } from "../../src/db/client";
import { searchProperties } from "../../src/domain/search";
import { RESILIENCE_FRESHNESS_DAYS } from "../../src/domain/resilience";

const ids = async (p: Promise<{ propertyId: string }[]>) => (await p).map((h) => h.propertyId).sort();

beforeEach(async () => {
  await db.execute(sql`DELETE FROM property_evidence`);
  await db.execute(sql`DELETE FROM payouts`);
  await db.execute(sql`DELETE FROM payments`);
  await db.execute(sql`DELETE FROM bookings`);
  await db.execute(sql`DELETE FROM properties`);
  await db.execute(sql`DELETE FROM hosts`);
  await db.execute(sql`INSERT INTO hosts (id,name,email) VALUES ('h1','Host','h@x.co.za')`);

  // verified whole-property inverter, router on backup
  await db.execute(sql`
    INSERT INTO properties (id,host_id,name,suburb,base_rate_cents,max_guests,
                            backup_power_kind,backup_power_scope,fibre_down_mbps,router_on_backup)
    VALUES ('verified','h1','Solar Cottage','Ballito',85000,4,'solar','whole_property',200,true)`);
  await db.execute(sql`
    INSERT INTO property_evidence (id,property_id,claim,file_key,status,reviewed_at)
    VALUES ('v1','verified','backup_power_scope','k','approved', now() - interval '5 days'),
           ('v2','verified','router_on_backup','k','approved', now() - interval '5 days')`);

  // claims the same thing, no evidence
  await db.execute(sql`
    INSERT INTO properties (id,host_id,name,suburb,base_rate_cents,max_guests,
                            backup_power_kind,backup_power_scope,router_on_backup)
    VALUES ('claimed','h1','Claimed Cottage','Ballito',80000,4,'inverter','whole_property',true)`);

  // says nothing about power at all
  await db.execute(sql`
    INSERT INTO properties (id,host_id,name,suburb,base_rate_cents,max_guests)
    VALUES ('silent','h1','Plain Cottage','Ballito',70000,4)`);
});

describe("searchProperties", () => {
  it("returns everything when nothing is filtered", async () => {
    expect(await ids(searchProperties({}))).toEqual(["claimed", "silent", "verified"]);
  });

  it("filters on suburb and guest count", async () => {
    expect(await ids(searchProperties({ suburb: "Ballito", guests: 4 }))).toHaveLength(3);
    expect(await ids(searchProperties({ guests: 9 }))).toEqual([]);
  });

  it("includes whole_property when the minimum is essentials", async () => {
    expect(await ids(searchProperties({ minBackupScope: "essentials" })))
      .toEqual(["claimed", "verified"]);
  });

  it("excludes a property that never stated its scope", async () => {
    const hits = await ids(searchProperties({ minBackupScope: "none" }));
    expect(hits).not.toContain("silent");
  });

  // Review Focus 4: the whole point. Without this, the honest host who did the
  // work ranks level with the one who only ticked a box.
  it("verifiedOnly keeps the verified property and drops the merely claimed one", async () => {
    expect(await ids(searchProperties({ minBackupScope: "whole_property", verifiedOnly: true })))
      .toEqual(["verified"]);
  });

  it("verifiedOnly also drops a property that said nothing", async () => {
    const hits = await ids(searchProperties({ routerOnBackup: true, verifiedOnly: true }));
    expect(hits).toEqual(["verified"]);
    expect(hits).not.toContain("silent");
  });

  it("verifiedOnly ignores an approval that has gone stale", async () => {
    await db.execute(sql`
      UPDATE property_evidence SET reviewed_at = now() - (${RESILIENCE_FRESHNESS_DAYS + 1} || ' days')::interval
       WHERE property_id='verified'`);
    expect(await ids(searchProperties({ minBackupScope: "whole_property", verifiedOnly: true })))
      .toEqual([]);
  });

  it("filters on a minimum fibre speed", async () => {
    expect(await ids(searchProperties({ minFibreMbps: 100 }))).toEqual(["verified"]);
    expect(await ids(searchProperties({ minFibreMbps: 500 }))).toEqual([]);
  });

  it("treats a false security claim as not matching a request for true", async () => {
    await db.execute(sql`UPDATE properties SET security_gated=false WHERE id='claimed'`);
    await db.execute(sql`UPDATE properties SET security_gated=true WHERE id='verified'`);
    expect(await ids(searchProperties({ securityGated: true }))).toEqual(["verified"]);
  });

  it("excludes a property already booked for those dates", async () => {
    await db.execute(sql`
      INSERT INTO bookings (id,property_id,guest_name,guest_email,guest_phone,
                            check_in,check_out,guests,nightly_cents,total_cents,status)
      VALUES ('b1','verified','G','g@x.co.za','0821234567','2027-03-02','2027-03-06',2,340000,375000,'confirmed')`);
    const hits = await ids(searchProperties({ checkIn: "2027-03-03", checkOut: "2027-03-05" }));
    expect(hits).not.toContain("verified");
    expect(hits).toContain("claimed");
  });

  it("does not exclude a property whose booking merely abuts the stay", async () => {
    await db.execute(sql`
      INSERT INTO bookings (id,property_id,guest_name,guest_email,guest_phone,
                            check_in,check_out,guests,nightly_cents,total_cents,status)
      VALUES ('b2','verified','G','g@x.co.za','0821234567','2027-03-02','2027-03-06',2,340000,375000,'confirmed')`);
    expect(await ids(searchProperties({ checkIn: "2027-03-06", checkOut: "2027-03-08" })))
      .toContain("verified");
  });

  it("ignores a cancelled booking when deciding availability", async () => {
    await db.execute(sql`
      INSERT INTO bookings (id,property_id,guest_name,guest_email,guest_phone,
                            check_in,check_out,guests,nightly_cents,total_cents,status)
      VALUES ('b3','verified','G','g@x.co.za','0821234567','2027-03-02','2027-03-06',2,340000,375000,'cancelled')`);
    expect(await ids(searchProperties({ checkIn: "2027-03-03", checkOut: "2027-03-05" })))
      .toContain("verified");
  });

  it("refuses a stay that is not a real range", async () => {
    await expect(searchProperties({ checkIn: "2027-03-05", checkOut: "2027-03-05" })).rejects.toThrow();
  });

  it("excludes an inactive property", async () => {
    await db.execute(sql`UPDATE properties SET active=false WHERE id='claimed'`);
    expect(await ids(searchProperties({}))).toEqual(["silent", "verified"]);
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run tests/integration/search.test.ts`
Expected: FAIL — cannot find module search

- [ ] **Step 3: Implement**

```ts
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
    where.push(sql`(p.backup_power_scope = ANY(${allowed})${verifiedClause("backup_power_scope")})`);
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
```

Note on `sql.join` and `sql.raw`: both are static methods on the `sql` tag that `src/db/client.ts` already re-exports, so the single `import { db, sql } from "../db/client"` is all you need and `src/db/client.ts` does not change. Column names reaching `sql.raw` come only from the hardcoded `booleanFilters` list, never from a caller.

- [ ] **Step 4: Run and verify**

Run: `npx vitest run tests/integration/search.test.ts`
Expected: 14 passed

- [ ] **Step 5: Run the whole suite**

Run: `npm test` then `npx tsc --noEmit`
Expected: every test passes — 144 before this plan, plus the new files.

- [ ] **Step 6: Commit**

```bash
git add apps/booking/src/domain/search.ts apps/booking/tests/integration/search.test.ts
git commit -m "feat(booking): search on backup power, fibre and security — verified only, if you ask"
```

---

## What this plan deliberately leaves out

- **File upload and storage.** `file_key` is an opaque reference. Receiving bytes needs an HTTP layer, which is subsystem B.
- **The visual identity, the badge's appearance, and the host-facing editing UI.** Subsystem B. This plan fixes only that the three states must be distinguishable.
- **Water backup.** Considered and excluded by the owner. The evidence machinery is generic over claim names, so it is later a migration and a filter, not a redesign.
- **Guest confirmation after a stay**, and **in-person verification**. Both are good second verification mechanisms; the first needs booking volume, the second does not scale and belongs with a premium tier.
- **Ranking.** Search orders by price then id. Putting verified listings first is a product decision for subsystem B, where it can be seen.
