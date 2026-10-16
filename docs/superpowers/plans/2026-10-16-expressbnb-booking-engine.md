# ExpressBNB Booking Engine Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A booking engine that takes a real booking and a real payment without
ever double-booking a property or losing money.

**Architecture:** A Next.js application with its domain logic in plain
TypeScript modules that know nothing about HTTP. Postgres holds the truth and
enforces the one rule that application code cannot — no two overlapping
bookings. Paystack takes the money; a webhook confirms it; a reconciliation job
catches the webhooks that never arrive.

**Tech Stack:** Next.js (App Router) · TypeScript · Postgres · Drizzle ORM ·
Paystack · Vitest

**Spec:** `docs/superpowers/specs/2026-10-16-expressbnb-marketplace-design.md`

**Out of scope for this plan:** the booking UI (own plan), host self-service,
reviews, messaging, search ranking, migration from WordPress.

## Global Constraints

- **All money is integer cents, ZAR.** No floats anywhere near an amount. Column
  names end `_cents`.
- **Dates are `DATE`, never `TIMESTAMP`.** A booking is for nights, not instants.
  Timezone is `Africa/Johannesburg`.
- **Check-out day is not occupied.** Date ranges are `[)` — inclusive of
  check-in, exclusive of check-out.
- **The server recalculates every total from the database.** An amount arriving
  from a browser is an input to validate, never a figure to trust.
- **Commission is 12%, taken from the host.** Default, flagged in the spec as
  needing the owner's confirmation before launch.
- **Cancellation:** free until 7 days before check-in; 50% until 48 hours;
  non-refundable inside 48 hours. Same confirmation caveat.
- **Hold duration is 15 minutes.**
- Every Paystack webhook is verified by HMAC-SHA512 before it is believed, and
  recorded by event id so a retry cannot be processed twice.

## Review Focus

Five things the spec implies, that a reasonable person would expect to work, and
that will bite if untested. Each has a test pinned to the task that owns it.

1. **Adjacent bookings must both succeed.** A booking ending 5 Dec and another
   starting 5 Dec do not overlap. If the exclusion constraint rejects the second,
   every turnover loses a night. *(Task 2)*
2. **A replayed webhook must change nothing.** Paystack retries. The same event
   arriving twice must not confirm twice or write two payout rows. *(Task 7)*
3. **A tampered amount must be refused.** A request claiming the penthouse costs
   R1 must fail on the server's own figure. *(Task 5)*
4. **check_out on or before check_in must be rejected** before it reaches the
   database, with a message a person can act on. *(Task 4)*
5. **An expired hold must free the dates.** If the sweeper misses, a weekend is
   blocked forever and nobody is told. *(Task 6)*

---

## File Structure

```
apps/booking/
  src/
    db/
      schema.ts            Drizzle table definitions
      client.ts            connection, one pool
      migrations/          generated SQL, committed
    domain/
      money.ts             cents arithmetic and formatting
      dates.ts             night counting, range validation
      quote.ts             what a stay costs
      availability.ts      is this property free
      booking.ts           hold, confirm, cancel, expire
      commission.ts        split a gross into commission and net
    payments/
      paystack.ts          initialise a transaction, verify, refund
      webhook.ts           signature check, idempotency, dispatch
    jobs/
      expire-holds.ts      runs every minute
      reconcile.ts         runs every 10 minutes
    app/api/               HTTP, thin — parses, calls domain, formats
  tests/
    domain/                pure unit tests, no database
    integration/           real Postgres, real constraint
```

Domain modules are pure and know nothing about HTTP or Drizzle where possible,
so they can be tested without a database. The database is involved only where
the database is the point — availability and the overlap constraint.

---

### Task 1: Project scaffold and a test that runs

**Files:**
- Create: `apps/booking/package.json`
- Create: `apps/booking/tsconfig.json`
- Create: `apps/booking/vitest.config.ts`
- Create: `apps/booking/.env.example`
- Test: `apps/booking/tests/smoke.test.ts`

**Interfaces:**
- Consumes: nothing
- Produces: a working `npm test` in `apps/booking`

- [ ] **Step 1: Create the application**

```bash
cd "C:/Users/BaptistaManuel/Downloads/Process Automation Specialist/marketingSystem"
mkdir -p apps/booking
cd apps/booking
npm init -y
npm install next@latest react react-dom drizzle-orm postgres
npm install -D typescript @types/node @types/react vitest dotenv drizzle-kit
```

- [ ] **Step 2: Write `vitest.config.ts`**

```ts
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    // Integration tests touch one shared database; running them in parallel
    // makes them flake against each other rather than against the code.
    fileParallelism: false,
  },
});
```

- [ ] **Step 3: Write `tsconfig.json`**

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "types": ["vitest/globals", "node"]
  },
  "include": ["src", "tests"]
}
```

- [ ] **Step 4: Write `.env.example`**

```
DATABASE_URL=postgres://user:pass@localhost:5432/expressbnb
PAYSTACK_SECRET_KEY=sk_test_xxx
PAYSTACK_PUBLIC_KEY=pk_test_xxx
HOLD_MINUTES=15
COMMISSION_PERCENT=12
```

- [ ] **Step 5: Write the smoke test**

```ts
// tests/smoke.test.ts
import { describe, it, expect } from "vitest";

describe("test harness", () => {
  it("runs", () => {
    expect(1 + 1).toBe(2);
  });
});
```

- [ ] **Step 6: Add the test script and run it**

Add to `package.json`: `"scripts": { "test": "vitest run" }`

Run: `npm test`
Expected: 1 passed

- [ ] **Step 7: Commit**

```bash
git add apps/booking
git commit -m "feat(booking): scaffold the booking engine with a test harness"
```

---

### Task 2: Schema, and the constraint that makes double booking impossible

**Files:**
- Create: `apps/booking/src/db/schema.ts`
- Create: `apps/booking/src/db/client.ts`
- Create: `apps/booking/src/db/migrations/0001_initial.sql`
- Test: `apps/booking/tests/integration/overlap.test.ts`

**Interfaces:**
- Consumes: Task 1's scaffold
- Produces: `db` (Drizzle client), and tables `hosts`, `properties`,
  `property_rates`, `bookings`, `payments`, `payouts`, `webhook_events`

- [ ] **Step 1: Write the failing integration test**

```ts
// tests/integration/overlap.test.ts
import { describe, it, expect, beforeEach } from "vitest";
import { db, sql } from "../../src/db/client";

async function seed() {
  await db.execute(sql`DELETE FROM bookings`);
  await db.execute(sql`DELETE FROM properties`);
  await db.execute(sql`DELETE FROM hosts`);
  await db.execute(sql`INSERT INTO hosts (id, name, email) VALUES ('h1','Host','h@x.co.za')`);
  await db.execute(sql`
    INSERT INTO properties (id, host_id, name, suburb, base_rate_cents, max_guests)
    VALUES ('p1','h1','Cottage','Ballito',85000,4)`);
}

async function book(id: string, checkIn: string, checkOut: string, status = "confirmed") {
  await db.execute(sql`
    INSERT INTO bookings (id, property_id, guest_name, guest_email, guest_phone,
                          check_in, check_out, guests, total_cents, status)
    VALUES (${id},'p1','G','g@x.co.za','0821234567',
            ${checkIn}::date, ${checkOut}::date, 2, 340000, ${status})`);
}

describe("overlap constraint", () => {
  beforeEach(seed);

  it("refuses a second booking over the same nights", async () => {
    await book("b1", "2026-12-01", "2026-12-05");
    await expect(book("b2", "2026-12-03", "2026-12-07")).rejects.toThrow();
  });

  // Review Focus 1: the turnover case. If this fails, every changeover day
  // loses a night of revenue and nobody notices for months.
  it("allows a booking starting the day another ends", async () => {
    await book("b1", "2026-12-01", "2026-12-05");
    await expect(book("b2", "2026-12-05", "2026-12-09")).resolves.not.toThrow();
  });

  it("ignores cancelled bookings when checking overlap", async () => {
    await book("b1", "2026-12-01", "2026-12-05", "cancelled");
    await expect(book("b2", "2026-12-01", "2026-12-05")).resolves.not.toThrow();
  });

  it("blocks against a live hold", async () => {
    await book("b1", "2026-12-01", "2026-12-05", "held");
    await expect(book("b2", "2026-12-02", "2026-12-04")).rejects.toThrow();
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `cd apps/booking && npx vitest run tests/integration/overlap.test.ts`
Expected: FAIL — relation "bookings" does not exist

- [ ] **Step 3: Write the migration**

```sql
-- src/db/migrations/0001_initial.sql
CREATE EXTENSION IF NOT EXISTS btree_gist;  -- needed to mix = and && in one constraint

CREATE TABLE hosts (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  email       TEXT NOT NULL,
  phone       TEXT,
  bank_name   TEXT,
  bank_account TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE properties (
  id              TEXT PRIMARY KEY,
  host_id         TEXT NOT NULL REFERENCES hosts(id),
  name            TEXT NOT NULL,
  suburb          TEXT NOT NULL,
  base_rate_cents INTEGER NOT NULL CHECK (base_rate_cents > 0),
  cleaning_fee_cents INTEGER NOT NULL DEFAULT 0 CHECK (cleaning_fee_cents >= 0),
  min_nights      INTEGER NOT NULL DEFAULT 1 CHECK (min_nights >= 1),
  max_guests      INTEGER NOT NULL CHECK (max_guests >= 1),
  active          BOOLEAN NOT NULL DEFAULT true,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Seasonal overrides. A night is priced by the most specific row covering it.
CREATE TABLE property_rates (
  id          TEXT PRIMARY KEY,
  property_id TEXT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  starts_on   DATE NOT NULL,
  ends_on     DATE NOT NULL,
  rate_cents  INTEGER NOT NULL CHECK (rate_cents > 0),
  min_nights  INTEGER,
  CHECK (ends_on > starts_on)
);

CREATE TABLE bookings (
  id            TEXT PRIMARY KEY,
  property_id   TEXT NOT NULL REFERENCES properties(id),
  guest_name    TEXT NOT NULL,
  guest_email   TEXT NOT NULL,
  guest_phone   TEXT NOT NULL,
  check_in      DATE NOT NULL,
  check_out     DATE NOT NULL,
  guests        INTEGER NOT NULL CHECK (guests >= 1),
  nightly_cents INTEGER NOT NULL DEFAULT 0,
  fees_cents    INTEGER NOT NULL DEFAULT 0,
  total_cents   INTEGER NOT NULL CHECK (total_cents >= 0),
  status        TEXT NOT NULL CHECK (status IN
                  ('held','confirmed','checked_in','completed','expired','cancelled','refunded')),
  held_until    TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (check_out > check_in)
);

-- The whole reason this is a relational database.
-- '[)' : check-out day is free, so a guest may arrive the day another leaves.
ALTER TABLE bookings ADD CONSTRAINT no_overlap
  EXCLUDE USING gist (
    property_id WITH =,
    daterange(check_in, check_out, '[)') WITH &&
  ) WHERE (status IN ('held','confirmed','checked_in'));

CREATE INDEX bookings_property_dates ON bookings (property_id, check_in, check_out);
CREATE INDEX bookings_held ON bookings (held_until) WHERE status = 'held';

CREATE TABLE payments (
  id           TEXT PRIMARY KEY,
  booking_id   TEXT NOT NULL REFERENCES bookings(id),
  reference    TEXT NOT NULL UNIQUE,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  status       TEXT NOT NULL CHECK (status IN ('pending','paid','failed','refunded')),
  paid_at      TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE payouts (
  id               TEXT PRIMARY KEY,
  booking_id       TEXT NOT NULL REFERENCES bookings(id) UNIQUE,
  host_id          TEXT NOT NULL REFERENCES hosts(id),
  gross_cents      INTEGER NOT NULL,
  commission_cents INTEGER NOT NULL,
  net_cents        INTEGER NOT NULL,
  status           TEXT NOT NULL CHECK (status IN ('due','paid','reversed')),
  due_after        DATE NOT NULL,
  paid_at          TIMESTAMPTZ,
  reference        TEXT,
  CHECK (gross_cents = commission_cents + net_cents)
);

-- Paystack retries. This table is what makes a retry harmless.
CREATE TABLE webhook_events (
  event_id     TEXT PRIMARY KEY,
  kind         TEXT NOT NULL,
  received_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

- [ ] **Step 4: Write the client**

```ts
// src/db/client.ts
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
export { sql } from "drizzle-orm";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set");

const queryClient = postgres(url, { max: 10 });
export const db = drizzle(queryClient);
```

- [ ] **Step 5: Apply the migration and run the test**

```bash
psql "$DATABASE_URL" -f src/db/migrations/0001_initial.sql
npx vitest run tests/integration/overlap.test.ts
```

Expected: 4 passed. If "allows a booking starting the day another ends" fails,
the `'[)'` bracket is wrong — do not proceed until it passes.

- [ ] **Step 6: Commit**

```bash
git add apps/booking/src/db apps/booking/tests/integration
git commit -m "feat(booking): schema, and a database constraint that makes double booking impossible"
```

---

### Task 3: Money in cents

**Files:**
- Create: `apps/booking/src/domain/money.ts`
- Test: `apps/booking/tests/domain/money.test.ts`

**Interfaces:**
- Consumes: nothing
- Produces: `rand(cents: number): string`, `toCents(rand: number): number`,
  `splitPercent(cents: number, percent: number): { part: number; rest: number }`

- [ ] **Step 1: Write the failing test**

```ts
// tests/domain/money.test.ts
import { describe, it, expect } from "vitest";
import { rand, toCents, splitPercent } from "../../src/domain/money";

describe("money", () => {
  it("formats cents as rands", () => {
    expect(rand(375000)).toBe("R3 750.00");
    expect(rand(0)).toBe("R0.00");
    expect(rand(5)).toBe("R0.05");
  });

  it("converts rands to cents without float error", () => {
    expect(toCents(3750)).toBe(375000);
    expect(toCents(0.1 + 0.2)).toBe(30);   // the reason this module exists
  });

  it("splits a percentage without losing a cent", () => {
    const { part, rest } = splitPercent(375000, 12);
    expect(part).toBe(45000);
    expect(part + rest).toBe(375000);
  });

  it("gives the rounding remainder to the larger share, never losing cents", () => {
    const { part, rest } = splitPercent(1001, 12);
    expect(part + rest).toBe(1001);
    expect(Number.isInteger(part)).toBe(true);
    expect(Number.isInteger(rest)).toBe(true);
  });

  it("refuses a non-integer amount", () => {
    expect(() => rand(12.5)).toThrow(/integer cents/);
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run tests/domain/money.test.ts`
Expected: FAIL — cannot find module money

- [ ] **Step 3: Implement**

```ts
// src/domain/money.ts

/** Everything in this system is integer cents. A float here is a bug later. */
function assertCents(cents: number): void {
  if (!Number.isInteger(cents)) {
    throw new Error(`expected integer cents, got ${cents}`);
  }
}

export function rand(cents: number): string {
  assertCents(cents);
  const neg = cents < 0;
  const abs = Math.abs(cents);
  const whole = Math.floor(abs / 100);
  const part = String(abs % 100).padStart(2, "0");
  // South African convention: space as the thousands separator.
  const grouped = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  return `${neg ? "-" : ""}R${grouped}.${part}`;
}

export function toCents(amountInRand: number): number {
  return Math.round(amountInRand * 100);
}

/**
 * Split cents by a percentage. The remainder goes to `rest`, so the two parts
 * always add back to the original — a cent lost here is a payout that will not
 * reconcile six months from now.
 */
export function splitPercent(cents: number, percent: number): { part: number; rest: number } {
  assertCents(cents);
  const part = Math.round((cents * percent) / 100);
  return { part, rest: cents - part };
}
```

- [ ] **Step 4: Run and verify**

Run: `npx vitest run tests/domain/money.test.ts`
Expected: 5 passed

- [ ] **Step 5: Commit**

```bash
git add apps/booking/src/domain/money.ts apps/booking/tests/domain/money.test.ts
git commit -m "feat(booking): money in integer cents, formatted the South African way"
```

---

### Task 4: Dates and nights

**Files:**
- Create: `apps/booking/src/domain/dates.ts`
- Test: `apps/booking/tests/domain/dates.test.ts`

**Interfaces:**
- Consumes: nothing
- Produces: `nights(checkIn: string, checkOut: string): number`,
  `validateStay(checkIn: string, checkOut: string): void` (throws `StayError`),
  `eachNight(checkIn: string, checkOut: string): string[]`,
  `class StayError extends Error`

- [ ] **Step 1: Write the failing test**

```ts
// tests/domain/dates.test.ts
import { describe, it, expect } from "vitest";
import { nights, validateStay, eachNight, StayError } from "../../src/domain/dates";

describe("dates", () => {
  it("counts nights, not days", () => {
    expect(nights("2026-12-01", "2026-12-05")).toBe(4);
    expect(nights("2026-12-01", "2026-12-02")).toBe(1);
  });

  it("lists each night, excluding check-out day", () => {
    expect(eachNight("2026-12-01", "2026-12-04"))
      .toEqual(["2026-12-01", "2026-12-02", "2026-12-03"]);
  });

  // Review Focus 4: a person must get a usable message, not a database error.
  it("rejects check-out on the same day as check-in", () => {
    expect(() => validateStay("2026-12-01", "2026-12-01"))
      .toThrow(StayError);
    expect(() => validateStay("2026-12-01", "2026-12-01"))
      .toThrow(/at least one night/);
  });

  it("rejects check-out before check-in", () => {
    expect(() => validateStay("2026-12-05", "2026-12-01")).toThrow(StayError);
  });

  it("rejects a malformed date", () => {
    expect(() => validateStay("5 December", "2026-12-09")).toThrow(/YYYY-MM-DD/);
  });

  it("counts nights correctly across a month boundary", () => {
    expect(nights("2026-12-29", "2027-01-02")).toBe(4);
  });

  it("counts nights correctly across a leap day", () => {
    expect(nights("2028-02-27", "2028-03-01")).toBe(3);
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run tests/domain/dates.test.ts`
Expected: FAIL — cannot find module dates

- [ ] **Step 3: Implement**

```ts
// src/domain/dates.ts

export class StayError extends Error {}

const ISO = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Dates are handled as plain YYYY-MM-DD strings and compared as UTC midnights.
 * A booking is for nights, not instants, so a Date carrying a time and a
 * timezone can only introduce the bug where a stay shifts by a day for guests
 * in another offset.
 */
function parse(iso: string): number {
  if (!ISO.test(iso)) throw new StayError(`date must be YYYY-MM-DD, got "${iso}"`);
  const ms = Date.parse(`${iso}T00:00:00Z`);
  if (Number.isNaN(ms)) throw new StayError(`not a real date: "${iso}"`);
  return ms;
}

const DAY_MS = 86_400_000;

export function nights(checkIn: string, checkOut: string): number {
  return Math.round((parse(checkOut) - parse(checkIn)) / DAY_MS);
}

export function validateStay(checkIn: string, checkOut: string): void {
  const n = nights(checkIn, checkOut);
  if (n < 1) throw new StayError("a stay must be at least one night");
}

export function eachNight(checkIn: string, checkOut: string): string[] {
  validateStay(checkIn, checkOut);
  const out: string[] = [];
  for (let t = parse(checkIn); t < parse(checkOut); t += DAY_MS) {
    out.push(new Date(t).toISOString().slice(0, 10));
  }
  return out;
}
```

- [ ] **Step 4: Run and verify**

Run: `npx vitest run tests/domain/dates.test.ts`
Expected: 7 passed

- [ ] **Step 5: Commit**

```bash
git add apps/booking/src/domain/dates.ts apps/booking/tests/domain/dates.test.ts
git commit -m "feat(booking): nights, not days, and dates that cannot drift across timezones"
```

---

### Task 5: Quoting a stay

**Files:**
- Create: `apps/booking/src/domain/quote.ts`
- Test: `apps/booking/tests/domain/quote.test.ts`

**Interfaces:**
- Consumes: `nights`, `eachNight`, `validateStay` (Task 4)
- Produces:
  `quote(property: QuoteProperty, rates: SeasonalRate[], checkIn: string, checkOut: string, guests: number): Quote`
  where
  `type QuoteProperty = { baseRateCents: number; cleaningFeeCents: number; minNights: number; maxGuests: number }`,
  `type SeasonalRate = { startsOn: string; endsOn: string; rateCents: number; minNights?: number }`,
  `type Quote = { nights: number; nightlyCents: number; feesCents: number; totalCents: number; lines: { label: string; cents: number }[] }`,
  `class QuoteError extends Error`

- [ ] **Step 1: Write the failing test**

```ts
// tests/domain/quote.test.ts
import { describe, it, expect } from "vitest";
import { quote, QuoteError } from "../../src/domain/quote";

const cottage = { baseRateCents: 85000, cleaningFeeCents: 35000, minNights: 1, maxGuests: 4 };

describe("quote", () => {
  it("prices nights at the base rate plus the cleaning fee", () => {
    const q = quote(cottage, [], "2026-11-02", "2026-11-06", 2);
    expect(q.nights).toBe(4);
    expect(q.nightlyCents).toBe(340000);
    expect(q.feesCents).toBe(35000);
    expect(q.totalCents).toBe(375000);
  });

  it("uses a seasonal rate for nights it covers", () => {
    const december = [{ startsOn: "2026-12-01", endsOn: "2027-01-10", rateCents: 150000 }];
    const q = quote(cottage, december, "2026-12-20", "2026-12-23", 2);
    expect(q.nightlyCents).toBe(450000);
  });

  it("mixes seasonal and base rates across the boundary", () => {
    const december = [{ startsOn: "2026-12-01", endsOn: "2027-01-10", rateCents: 150000 }];
    // 29, 30 Nov at base; 1, 2 Dec at the season rate
    const q = quote(cottage, december, "2026-11-29", "2026-12-03", 2);
    expect(q.nightlyCents).toBe(85000 * 2 + 150000 * 2);
  });

  it("refuses more guests than the property takes", () => {
    expect(() => quote(cottage, [], "2026-11-02", "2026-11-06", 9))
      .toThrow(/takes up to 4/);
  });

  it("refuses a stay shorter than the minimum", () => {
    const strict = { ...cottage, minNights: 3 };
    expect(() => quote(strict, [], "2026-11-02", "2026-11-04", 2))
      .toThrow(/at least 3 nights/);
  });

  it("applies a seasonal minimum stay over the property's own", () => {
    const december = [{ startsOn: "2026-12-01", endsOn: "2027-01-10", rateCents: 150000, minNights: 5 }];
    expect(() => quote(cottage, december, "2026-12-20", "2026-12-23", 2))
      .toThrow(/at least 5 nights/);
  });

  it("returns lines that add up to the total", () => {
    const q = quote(cottage, [], "2026-11-02", "2026-11-06", 2);
    expect(q.lines.reduce((s, l) => s + l.cents, 0)).toBe(q.totalCents);
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run tests/domain/quote.test.ts`
Expected: FAIL — cannot find module quote

- [ ] **Step 3: Implement**

```ts
// src/domain/quote.ts
import { eachNight, nights, validateStay } from "./dates";

export class QuoteError extends Error {}

export type QuoteProperty = {
  baseRateCents: number;
  cleaningFeeCents: number;
  minNights: number;
  maxGuests: number;
};

export type SeasonalRate = {
  startsOn: string;
  endsOn: string;      // exclusive, like every other range here
  rateCents: number;
  minNights?: number;
};

export type Quote = {
  nights: number;
  nightlyCents: number;
  feesCents: number;
  totalCents: number;
  lines: { label: string; cents: number }[];
};

function rateFor(night: string, base: number, rates: SeasonalRate[]): SeasonalRate | null {
  return rates.find((r) => night >= r.startsOn && night < r.endsOn) ?? null;
}

export function quote(
  property: QuoteProperty,
  rates: SeasonalRate[],
  checkIn: string,
  checkOut: string,
  guests: number,
): Quote {
  validateStay(checkIn, checkOut);

  if (guests > property.maxGuests) {
    throw new QuoteError(`this place takes up to ${property.maxGuests} guests`);
  }

  const list = eachNight(checkIn, checkOut);
  const n = nights(checkIn, checkOut);

  // A seasonal minimum applies if any night of the stay falls inside it.
  const minimum = list.reduce((min, night) => {
    const season = rateFor(night, property.baseRateCents, rates);
    return Math.max(min, season?.minNights ?? 0);
  }, property.minNights);

  if (n < minimum) {
    throw new QuoteError(`these dates need at least ${minimum} nights`);
  }

  const nightlyCents = list.reduce((sum, night) => {
    const season = rateFor(night, property.baseRateCents, rates);
    return sum + (season?.rateCents ?? property.baseRateCents);
  }, 0);

  const feesCents = property.cleaningFeeCents;

  return {
    nights: n,
    nightlyCents,
    feesCents,
    totalCents: nightlyCents + feesCents,
    lines: [
      { label: `${n} night${n === 1 ? "" : "s"}`, cents: nightlyCents },
      ...(feesCents > 0 ? [{ label: "Cleaning fee", cents: feesCents }] : []),
    ],
  };
}
```

- [ ] **Step 4: Run and verify**

Run: `npx vitest run tests/domain/quote.test.ts`
Expected: 7 passed

- [ ] **Step 5: Write the amount-tampering test** *(Review Focus 3)*

This belongs here because `quote` is the server's own figure — the one a
request's claimed amount is checked against.

```ts
// append to tests/domain/quote.test.ts
import { assertAmountMatches } from "../../src/domain/quote";

describe("amount tampering", () => {
  it("refuses a claimed total that is not the server's own", () => {
    const q = quote(cottage, [], "2026-11-02", "2026-11-06", 2);
    expect(() => assertAmountMatches(q, 100)).toThrow(/does not match/);
  });

  it("accepts the server's own total", () => {
    const q = quote(cottage, [], "2026-11-02", "2026-11-06", 2);
    expect(() => assertAmountMatches(q, q.totalCents)).not.toThrow();
  });
});
```

- [ ] **Step 6: Implement the guard**

```ts
// append to src/domain/quote.ts

/**
 * The browser sends a booking request; it does not get to say what the stay
 * costs. Without this, a changed number in devtools books the penthouse for R1.
 */
export function assertAmountMatches(q: Quote, claimedCents: number): void {
  if (claimedCents !== q.totalCents) {
    throw new QuoteError(
      `the amount does not match: this stay costs ${q.totalCents} cents`,
    );
  }
}
```

- [ ] **Step 7: Run and verify**

Run: `npx vitest run tests/domain/quote.test.ts`
Expected: 9 passed

- [ ] **Step 8: Commit**

```bash
git add apps/booking/src/domain/quote.ts apps/booking/tests/domain/quote.test.ts
git commit -m "feat(booking): quote a stay from the server's own figures, never the browser's"
```

---

### Task 6: Holds — creating them, and expiring them

**Files:**
- Create: `apps/booking/src/domain/booking.ts`
- Create: `apps/booking/src/jobs/expire-holds.ts`
- Test: `apps/booking/tests/integration/hold.test.ts`

**Interfaces:**
- Consumes: `db` (Task 2), `quote` (Task 5), `validateStay` (Task 4)
- Produces:
  `createHold(input: HoldInput): Promise<{ bookingId: string; totalCents: number; heldUntil: Date }>`,
  `expireStaleHolds(now?: Date): Promise<number>`,
  `class DatesTakenError extends Error`
  where `type HoldInput = { propertyId: string; checkIn: string; checkOut: string; guests: number; guest: { name: string; email: string; phone: string } }`

- [ ] **Step 1: Write the failing test**

```ts
// tests/integration/hold.test.ts
import { describe, it, expect, beforeEach } from "vitest";
import { db, sql } from "../../src/db/client";
import { createHold, DatesTakenError } from "../../src/domain/booking";
import { expireStaleHolds } from "../../src/jobs/expire-holds";

const guest = { name: "Thandi", email: "t@x.co.za", phone: "0821234567" };

beforeEach(async () => {
  await db.execute(sql`DELETE FROM payouts`);
  await db.execute(sql`DELETE FROM payments`);
  await db.execute(sql`DELETE FROM bookings`);
  await db.execute(sql`DELETE FROM properties`);
  await db.execute(sql`DELETE FROM hosts`);
  await db.execute(sql`INSERT INTO hosts (id,name,email) VALUES ('h1','Host','h@x.co.za')`);
  await db.execute(sql`
    INSERT INTO properties (id,host_id,name,suburb,base_rate_cents,cleaning_fee_cents,max_guests)
    VALUES ('p1','h1','Cottage','Ballito',85000,35000,4)`);
});

describe("holds", () => {
  it("creates a hold and returns the server's total", async () => {
    const r = await createHold({
      propertyId: "p1", checkIn: "2026-11-02", checkOut: "2026-11-06", guests: 2, guest,
    });
    expect(r.totalCents).toBe(375000);
    expect(r.heldUntil.getTime()).toBeGreaterThan(Date.now());
  });

  it("refuses dates already held by someone else", async () => {
    await createHold({ propertyId: "p1", checkIn: "2026-11-02", checkOut: "2026-11-06", guests: 2, guest });
    await expect(
      createHold({ propertyId: "p1", checkIn: "2026-11-03", checkOut: "2026-11-05", guests: 2, guest }),
    ).rejects.toThrow(DatesTakenError);
  });

  // Review Focus 5: if this does not work, a weekend is blocked forever.
  it("frees the dates once the hold expires", async () => {
    await createHold({ propertyId: "p1", checkIn: "2026-11-02", checkOut: "2026-11-06", guests: 2, guest });
    const future = new Date(Date.now() + 16 * 60 * 1000);

    const swept = await expireStaleHolds(future);
    expect(swept).toBe(1);

    await expect(
      createHold({ propertyId: "p1", checkIn: "2026-11-02", checkOut: "2026-11-06", guests: 2, guest }),
    ).resolves.toBeTruthy();
  });

  it("does not expire a confirmed booking", async () => {
    const r = await createHold({ propertyId: "p1", checkIn: "2026-11-02", checkOut: "2026-11-06", guests: 2, guest });
    await db.execute(sql`UPDATE bookings SET status='confirmed', held_until=NULL WHERE id=${r.bookingId}`);
    const swept = await expireStaleHolds(new Date(Date.now() + 60 * 60 * 1000));
    expect(swept).toBe(0);
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run tests/integration/hold.test.ts`
Expected: FAIL — cannot find module booking

- [ ] **Step 3: Implement the hold**

```ts
// src/domain/booking.ts
import { randomUUID } from "node:crypto";
import { db, sql } from "../db/client";
import { quote, type SeasonalRate } from "./quote";

export class DatesTakenError extends Error {}
export class PropertyNotFoundError extends Error {}

export type HoldInput = {
  propertyId: string;
  checkIn: string;
  checkOut: string;
  guests: number;
  guest: { name: string; email: string; phone: string };
};

const HOLD_MINUTES = Number(process.env.HOLD_MINUTES ?? 15);

export async function createHold(input: HoldInput) {
  const rows = await db.execute(sql`
    SELECT base_rate_cents, cleaning_fee_cents, min_nights, max_guests
    FROM properties WHERE id = ${input.propertyId} AND active = true`);
  const p = (rows as unknown as any[])[0];
  if (!p) throw new PropertyNotFoundError(`no such property: ${input.propertyId}`);

  const seasonRows = await db.execute(sql`
    SELECT starts_on, ends_on, rate_cents, min_nights
    FROM property_rates WHERE property_id = ${input.propertyId}`);
  const rates: SeasonalRate[] = (seasonRows as unknown as any[]).map((r) => ({
    startsOn: String(r.starts_on).slice(0, 10),
    endsOn: String(r.ends_on).slice(0, 10),
    rateCents: r.rate_cents,
    minNights: r.min_nights ?? undefined,
  }));

  const q = quote(
    {
      baseRateCents: p.base_rate_cents,
      cleaningFeeCents: p.cleaning_fee_cents,
      minNights: p.min_nights,
      maxGuests: p.max_guests,
    },
    rates, input.checkIn, input.checkOut, input.guests,
  );

  const bookingId = randomUUID();
  const heldUntil = new Date(Date.now() + HOLD_MINUTES * 60 * 1000);

  try {
    await db.execute(sql`
      INSERT INTO bookings (id, property_id, guest_name, guest_email, guest_phone,
                            check_in, check_out, guests, nightly_cents, fees_cents,
                            total_cents, status, held_until)
      VALUES (${bookingId}, ${input.propertyId}, ${input.guest.name},
              ${input.guest.email}, ${input.guest.phone},
              ${input.checkIn}::date, ${input.checkOut}::date, ${input.guests},
              ${q.nightlyCents}, ${q.feesCents}, ${q.totalCents}, 'held', ${heldUntil})`);
  } catch (err) {
    // 23P01 is Postgres' exclusion_violation: the constraint did its job and
    // somebody else got these dates first. This is the race we cannot lose.
    if ((err as { code?: string }).code === "23P01") {
      throw new DatesTakenError("those dates were just taken");
    }
    throw err;
  }

  return { bookingId, totalCents: q.totalCents, heldUntil };
}
```

- [ ] **Step 4: Implement the sweeper**

```ts
// src/jobs/expire-holds.ts
import { db, sql } from "../db/client";

/**
 * Runs every minute. A hold that outlives its expiry blocks a weekend for ever,
 * and nothing else in the system notices.
 */
export async function expireStaleHolds(now: Date = new Date()): Promise<number> {
  const result = await db.execute(sql`
    UPDATE bookings
       SET status = 'expired', held_until = NULL
     WHERE status = 'held' AND held_until < ${now}`);
  return (result as unknown as { count?: number }).count ?? 0;
}
```

- [ ] **Step 5: Run and verify**

Run: `npx vitest run tests/integration/hold.test.ts`
Expected: 4 passed

- [ ] **Step 6: Commit**

```bash
git add apps/booking/src/domain/booking.ts apps/booking/src/jobs/expire-holds.ts apps/booking/tests/integration/hold.test.ts
git commit -m "feat(booking): holds that block dates while paying, and release them when they lapse"
```

---

### Task 7: Paystack webhook — verified, and safe to replay

**Files:**
- Create: `apps/booking/src/payments/webhook.ts`
- Create: `apps/booking/src/domain/commission.ts`
- Test: `apps/booking/tests/integration/webhook.test.ts`

**Interfaces:**
- Consumes: `db` (Task 2), `splitPercent` (Task 3)
- Produces:
  `verifySignature(rawBody: string, signature: string | null, secret: string): boolean`,
  `handleWebhook(rawBody: string, signature: string | null): Promise<{ handled: boolean; reason?: string }>`,
  `commissionFor(grossCents: number): { commissionCents: number; netCents: number }`

- [ ] **Step 1: Write the failing test**

```ts
// tests/integration/webhook.test.ts
import { describe, it, expect, beforeEach } from "vitest";
import { createHmac } from "node:crypto";
import { db, sql } from "../../src/db/client";
import { verifySignature, handleWebhook } from "../../src/payments/webhook";

const SECRET = "sk_test_secret";
process.env.PAYSTACK_SECRET_KEY = SECRET;

function signed(body: unknown) {
  const raw = JSON.stringify(body);
  const sig = createHmac("sha512", SECRET).update(raw).digest("hex");
  return { raw, sig };
}

function chargeEvent(id: string, reference: string, amountCents: number) {
  return { id, event: "charge.success", data: { reference, amount: amountCents, status: "success" } };
}

beforeEach(async () => {
  await db.execute(sql`DELETE FROM webhook_events`);
  await db.execute(sql`DELETE FROM payouts`);
  await db.execute(sql`DELETE FROM payments`);
  await db.execute(sql`DELETE FROM bookings`);
  await db.execute(sql`DELETE FROM properties`);
  await db.execute(sql`DELETE FROM hosts`);
  await db.execute(sql`INSERT INTO hosts (id,name,email) VALUES ('h1','Host','h@x.co.za')`);
  await db.execute(sql`
    INSERT INTO properties (id,host_id,name,suburb,base_rate_cents,max_guests)
    VALUES ('p1','h1','Cottage','Ballito',85000,4)`);
  await db.execute(sql`
    INSERT INTO bookings (id,property_id,guest_name,guest_email,guest_phone,
                          check_in,check_out,guests,total_cents,status,held_until)
    VALUES ('b1','p1','G','g@x.co.za','0821234567','2026-11-02','2026-11-06',2,375000,'held',now()+interval '10 minutes')`);
  await db.execute(sql`
    INSERT INTO payments (id,booking_id,reference,amount_cents,status)
    VALUES ('pay1','b1','ref_1',375000,'pending')`);
});

describe("webhook signature", () => {
  it("accepts a correctly signed body", () => {
    const { raw, sig } = signed(chargeEvent("e1", "ref_1", 375000));
    expect(verifySignature(raw, sig, SECRET)).toBe(true);
  });

  it("rejects a tampered body", () => {
    const { sig } = signed(chargeEvent("e1", "ref_1", 375000));
    expect(verifySignature('{"amount":1}', sig, SECRET)).toBe(false);
  });

  it("rejects a missing signature", () => {
    const { raw } = signed(chargeEvent("e1", "ref_1", 375000));
    expect(verifySignature(raw, null, SECRET)).toBe(false);
  });
});

describe("webhook handling", () => {
  it("confirms the booking and writes one payout", async () => {
    const { raw, sig } = signed(chargeEvent("e1", "ref_1", 375000));
    const r = await handleWebhook(raw, sig);
    expect(r.handled).toBe(true);

    const b = (await db.execute(sql`SELECT status FROM bookings WHERE id='b1'`) as unknown as any[])[0];
    expect(b.status).toBe("confirmed");

    const p = (await db.execute(sql`SELECT * FROM payouts WHERE booking_id='b1'`) as unknown as any[])[0];
    expect(p.gross_cents).toBe(375000);
    expect(p.commission_cents).toBe(45000);   // 12%
    expect(p.net_cents).toBe(330000);
  });

  // Review Focus 2: Paystack retries. Twice must equal once.
  it("ignores the same event arriving twice", async () => {
    const { raw, sig } = signed(chargeEvent("e1", "ref_1", 375000));
    await handleWebhook(raw, sig);
    const second = await handleWebhook(raw, sig);

    expect(second.handled).toBe(false);
    expect(second.reason).toMatch(/already/);

    const rows = await db.execute(sql`SELECT count(*)::int AS n FROM payouts WHERE booking_id='b1'`);
    expect((rows as unknown as any[])[0].n).toBe(1);
  });

  it("refuses an event whose amount does not match the booking", async () => {
    const { raw, sig } = signed(chargeEvent("e9", "ref_1", 100));
    const r = await handleWebhook(raw, sig);
    expect(r.handled).toBe(false);
    expect(r.reason).toMatch(/amount/);
  });

  it("refuses an unsigned request outright", async () => {
    const { raw } = signed(chargeEvent("e2", "ref_1", 375000));
    const r = await handleWebhook(raw, null);
    expect(r.handled).toBe(false);
    expect(r.reason).toMatch(/signature/);
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run tests/integration/webhook.test.ts`
Expected: FAIL — cannot find module webhook

- [ ] **Step 3: Implement commission**

```ts
// src/domain/commission.ts
import { splitPercent } from "./money";

const PERCENT = Number(process.env.COMMISSION_PERCENT ?? 12);

/**
 * 12% of the gross, taken from the host. Default from the spec, pending the
 * owner's confirmation. The remainder is the host's, and the two always add
 * back to the gross.
 */
export function commissionFor(grossCents: number): { commissionCents: number; netCents: number } {
  const { part, rest } = splitPercent(grossCents, PERCENT);
  return { commissionCents: part, netCents: rest };
}
```

- [ ] **Step 4: Implement the webhook**

```ts
// src/payments/webhook.ts
import { createHmac, timingSafeEqual } from "node:crypto";
import { randomUUID } from "node:crypto";
import { db, sql } from "../db/client";
import { commissionFor } from "../domain/commission";

/**
 * Anyone can POST to a webhook URL. Paystack signs every call with HMAC-SHA512
 * over the exact raw body. Compared in constant time, because comparing
 * signatures with === leaks their contents one byte at a time.
 */
export function verifySignature(rawBody: string, signature: string | null, secret: string): boolean {
  if (!signature) return false;
  const expected = createHmac("sha512", secret).update(rawBody).digest("hex");
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(signature, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export async function handleWebhook(
  rawBody: string,
  signature: string | null,
): Promise<{ handled: boolean; reason?: string }> {
  const secret = process.env.PAYSTACK_SECRET_KEY;
  if (!secret) throw new Error("PAYSTACK_SECRET_KEY is not set");

  if (!verifySignature(rawBody, signature, secret)) {
    return { handled: false, reason: "bad signature" };
  }

  const event = JSON.parse(rawBody) as {
    id: string;
    event: string;
    data: { reference: string; amount: number; status: string };
  };

  if (event.event !== "charge.success") {
    return { handled: false, reason: `ignored event ${event.event}` };
  }

  // Idempotency: a retry must change nothing. The primary key does the work.
  try {
    await db.execute(sql`
      INSERT INTO webhook_events (event_id, kind) VALUES (${event.id}, ${event.event})`);
  } catch (err) {
    if ((err as { code?: string }).code === "23505") {
      return { handled: false, reason: "already processed" };
    }
    throw err;
  }

  const payRows = await db.execute(sql`
    SELECT p.id, p.booking_id, p.amount_cents, b.property_id, b.check_in, b.status AS booking_status
      FROM payments p JOIN bookings b ON b.id = p.booking_id
     WHERE p.reference = ${event.data.reference}`);
  const pay = (payRows as unknown as any[])[0];
  if (!pay) return { handled: false, reason: "unknown reference" };

  if (pay.amount_cents !== event.data.amount) {
    return { handled: false, reason: "amount does not match the booking" };
  }

  const hostRows = await db.execute(sql`
    SELECT host_id FROM properties WHERE id = ${pay.property_id}`);
  const hostId = (hostRows as unknown as any[])[0].host_id;

  const { commissionCents, netCents } = commissionFor(pay.amount_cents);

  await db.execute(sql`
    UPDATE payments SET status='paid', paid_at=now() WHERE id=${pay.id}`);
  await db.execute(sql`
    UPDATE bookings SET status='confirmed', held_until=NULL WHERE id=${pay.booking_id}`);
  await db.execute(sql`
    INSERT INTO payouts (id, booking_id, host_id, gross_cents, commission_cents,
                         net_cents, status, due_after)
    VALUES (${randomUUID()}, ${pay.booking_id}, ${hostId}, ${pay.amount_cents},
            ${commissionCents}, ${netCents}, 'due', ${pay.check_in})
    ON CONFLICT (booking_id) DO NOTHING`);

  return { handled: true };
}
```

- [ ] **Step 5: Run and verify**

Run: `npx vitest run tests/integration/webhook.test.ts`
Expected: 7 passed

- [ ] **Step 6: Commit**

```bash
git add apps/booking/src/payments/webhook.ts apps/booking/src/domain/commission.ts apps/booking/tests/integration/webhook.test.ts
git commit -m "feat(booking): a webhook that is verified, idempotent, and writes the payout once"
```

---

### Task 8: Reconciliation — catching the webhook that never arrived

**Files:**
- Create: `apps/booking/src/payments/paystack.ts`
- Create: `apps/booking/src/jobs/reconcile.ts`
- Test: `apps/booking/tests/integration/reconcile.test.ts`

**Interfaces:**
- Consumes: `db` (Task 2), `commissionFor` (Task 7)
- Produces:
  `initialiseTransaction(args: { reference: string; amountCents: number; email: string }): Promise<{ authorizationUrl: string }>`,
  `fetchTransaction(reference: string): Promise<{ status: string; amountCents: number } | null>`,
  `reconcileStaleHolds(deps?: { fetch?: typeof fetchTransaction }, now?: Date): Promise<number>`

- [ ] **Step 1: Write the failing test**

```ts
// tests/integration/reconcile.test.ts
import { describe, it, expect, beforeEach } from "vitest";
import { db, sql } from "../../src/db/client";
import { reconcileStaleHolds } from "../../src/jobs/reconcile";

beforeEach(async () => {
  await db.execute(sql`DELETE FROM payouts`);
  await db.execute(sql`DELETE FROM payments`);
  await db.execute(sql`DELETE FROM bookings`);
  await db.execute(sql`DELETE FROM properties`);
  await db.execute(sql`DELETE FROM hosts`);
  await db.execute(sql`INSERT INTO hosts (id,name,email) VALUES ('h1','Host','h@x.co.za')`);
  await db.execute(sql`
    INSERT INTO properties (id,host_id,name,suburb,base_rate_cents,max_guests)
    VALUES ('p1','h1','Cottage','Ballito',85000,4)`);
  // a hold that is 25 minutes old: webhook should have arrived and did not
  await db.execute(sql`
    INSERT INTO bookings (id,property_id,guest_name,guest_email,guest_phone,
                          check_in,check_out,guests,total_cents,status,held_until,created_at)
    VALUES ('b1','p1','G','g@x.co.za','0821234567','2026-11-02','2026-11-06',2,375000,
            'held', now() - interval '10 minutes', now() - interval '25 minutes')`);
  await db.execute(sql`
    INSERT INTO payments (id,booking_id,reference,amount_cents,status)
    VALUES ('pay1','b1','ref_1',375000,'pending')`);
});

describe("reconciliation", () => {
  it("confirms a stale hold whose money actually landed", async () => {
    const fetch = async () => ({ status: "success", amountCents: 375000 });
    const n = await reconcileStaleHolds({ fetch });
    expect(n).toBe(1);

    const b = (await db.execute(sql`SELECT status FROM bookings WHERE id='b1'`) as unknown as any[])[0];
    expect(b.status).toBe("confirmed");

    const p = (await db.execute(sql`SELECT net_cents FROM payouts WHERE booking_id='b1'`) as unknown as any[])[0];
    expect(p.net_cents).toBe(330000);
  });

  it("leaves a hold alone when the money did not land", async () => {
    const fetch = async () => ({ status: "abandoned", amountCents: 0 });
    const n = await reconcileStaleHolds({ fetch });
    expect(n).toBe(0);

    const b = (await db.execute(sql`SELECT status FROM bookings WHERE id='b1'`) as unknown as any[])[0];
    expect(b.status).toBe("held");
  });

  it("does not confirm when Paystack reports a different amount", async () => {
    const fetch = async () => ({ status: "success", amountCents: 100 });
    const n = await reconcileStaleHolds({ fetch });
    expect(n).toBe(0);
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run tests/integration/reconcile.test.ts`
Expected: FAIL — cannot find module reconcile

- [ ] **Step 3: Implement the Paystack client**

```ts
// src/payments/paystack.ts
const BASE = "https://api.paystack.co";

function secret(): string {
  const k = process.env.PAYSTACK_SECRET_KEY;
  if (!k) throw new Error("PAYSTACK_SECRET_KEY is not set");
  return k;
}

export async function initialiseTransaction(args: {
  reference: string;
  amountCents: number;
  email: string;
}): Promise<{ authorizationUrl: string }> {
  const res = await fetch(`${BASE}/transaction/initialize`, {
    method: "POST",
    headers: { Authorization: `Bearer ${secret()}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      reference: args.reference,
      amount: args.amountCents,   // Paystack takes the minor unit, same as us
      email: args.email,
      currency: "ZAR",
    }),
  });
  if (!res.ok) throw new Error(`Paystack ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const body = await res.json();
  return { authorizationUrl: body.data.authorization_url };
}

export async function fetchTransaction(
  reference: string,
): Promise<{ status: string; amountCents: number } | null> {
  const res = await fetch(`${BASE}/transaction/verify/${encodeURIComponent(reference)}`, {
    headers: { Authorization: `Bearer ${secret()}` },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Paystack ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const body = await res.json();
  return { status: body.data.status, amountCents: body.data.amount };
}
```

- [ ] **Step 4: Implement reconciliation**

```ts
// src/jobs/reconcile.ts
import { randomUUID } from "node:crypto";
import { db, sql } from "../db/client";
import { commissionFor } from "../domain/commission";
import { fetchTransaction } from "../payments/paystack";

/**
 * Every booking system eventually takes money and shows a failure, because a
 * webhook did not arrive. This job is the answer: for any hold older than 20
 * minutes, ask Paystack directly whether the money landed.
 *
 * `deps.fetch` is injected so tests do not call Paystack.
 */
export async function reconcileStaleHolds(
  deps: { fetch?: typeof fetchTransaction } = {},
  now: Date = new Date(),
): Promise<number> {
  const ask = deps.fetch ?? fetchTransaction;
  const cutoff = new Date(now.getTime() - 20 * 60 * 1000);

  const rows = await db.execute(sql`
    SELECT p.id AS payment_id, p.reference, p.amount_cents, p.booking_id,
           b.check_in, pr.host_id
      FROM payments p
      JOIN bookings b ON b.id = p.booking_id
      JOIN properties pr ON pr.id = b.property_id
     WHERE b.status = 'held' AND p.status = 'pending' AND b.created_at < ${cutoff}`);

  let confirmed = 0;
  for (const row of rows as unknown as any[]) {
    const tx = await ask(row.reference);
    if (!tx || tx.status !== "success") continue;
    if (tx.amountCents !== row.amount_cents) continue;   // never confirm a mismatch

    const { commissionCents, netCents } = commissionFor(row.amount_cents);
    await db.execute(sql`UPDATE payments SET status='paid', paid_at=now() WHERE id=${row.payment_id}`);
    await db.execute(sql`UPDATE bookings SET status='confirmed', held_until=NULL WHERE id=${row.booking_id}`);
    await db.execute(sql`
      INSERT INTO payouts (id, booking_id, host_id, gross_cents, commission_cents, net_cents, status, due_after)
      VALUES (${randomUUID()}, ${row.booking_id}, ${row.host_id}, ${row.amount_cents},
              ${commissionCents}, ${netCents}, 'due', ${row.check_in})
      ON CONFLICT (booking_id) DO NOTHING`);
    confirmed += 1;
  }
  return confirmed;
}
```

- [ ] **Step 5: Run and verify**

Run: `npx vitest run tests/integration/reconcile.test.ts`
Expected: 3 passed

- [ ] **Step 6: Run the whole suite**

Run: `npm test`
Expected: all tests pass across money, dates, quote, overlap, hold, webhook, reconcile

- [ ] **Step 7: Commit**

```bash
git add apps/booking/src/payments/paystack.ts apps/booking/src/jobs/reconcile.ts apps/booking/tests/integration/reconcile.test.ts
git commit -m "feat(booking): reconcile stale holds against Paystack so a lost webhook cannot cost a booking"
```

---

## What this plan deliberately leaves out

- **The booking UI.** Own plan. This one produces a tested engine with an API.
- **Refunds and the cancellation policy.** They depend on the owner confirming
  the policy, and belong with the UI that explains it.
- **Emails.** A booking that confirms silently is still a confirmed booking; the
  transactional email work is small and better done against real templates.
- **Host self-service, reviews, messaging, search ranking.** Separate subsystems
  per the spec.
- **Migration from WordPress.** Gated on the dress rehearsal, which needs the
  engine to exist first.
