# Tenant Model + Postgres Migration — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move the CRM store from a single lowdb JSON file to Postgres, introduce a first-class `Business` entity, and scope every existing record to a `businessId` so the system can serve multiple businesses from one deployment.

**Architecture:** Hand-rolled `pg` pool + plain-SQL migration runner — no ORM, matching this codebase's existing style (it hand-rolls its own logger, queue, and provider base). The exported `db` object keeps its current shape so the four consuming files change minimally, but **every method gains a required leading `businessId` parameter**, making an unscoped query a TypeScript compile error rather than a silent cross-tenant data leak. Repositories are split one-per-entity under `data/repos/` per the project's many-small-files rule.

**Tech Stack:** TypeScript (ESM, `.js` import suffixes), Node 22, `pg` (node-postgres), Vitest, Postgres 16.

## Global Constraints

- ESM only. Every relative import **must** carry a `.js` suffix (e.g. `import { pool } from "./pg.js"`), even though sources are `.ts`.
- No ORM, no query builder. Parameterised SQL only — never string-interpolate values into SQL.
- Immutability: repository functions return new objects; never mutate an input argument.
- Files stay focused: 200–400 lines typical, 800 hard max.
- Every `db` method takes `businessId` as its **first** parameter. No exceptions, no default value.
- Database columns are `snake_case`; TypeScript properties are `camelCase`. Mapping happens in the repository layer only.
- Timestamps are stored as `timestamptz` and returned to TypeScript as ISO 8601 strings, preserving the existing `createdAt: string` contract.
- No `console.log`. Use `createLogger` from `server/src/logger.js`.
- This plan does **not** touch OAuth, credential storage, the provider layer, or dashboard auth. Those are Plans 2–4.

## Prerequisites

A Postgres 16 instance reachable from the dev machine. If you do not have one, from the repo root:

```bash
docker run --name marketing-pg -e POSTGRES_PASSWORD=devpass -e POSTGRES_USER=marketing -e POSTGRES_DB=marketing -p 5432:5432 -d postgres:16
docker exec marketing-pg psql -U marketing -d marketing -c "CREATE DATABASE marketing_test;"
```

This yields:
- `DATABASE_URL=postgres://marketing:devpass@localhost:5432/marketing`
- `DATABASE_URL_TEST=postgres://marketing:devpass@localhost:5432/marketing_test`

## File Structure

**Create:**
- `server/migrations/001_init.sql` — businesses table + five scoped tables
- `server/src/data/pg.ts` — connection pool, `query()` helper, `withTransaction()`
- `server/src/data/migrate.ts` — SQL migration runner, tracks applied files
- `server/src/data/rows.ts` — shared row→domain mapping helpers
- `server/src/data/repos/businesses.ts` — business CRUD
- `server/src/data/repos/contacts.ts`
- `server/src/data/repos/reviews.ts`
- `server/src/data/repos/drafts.ts`
- `server/src/data/repos/campaigns.ts`
- `server/src/data/repos/events.ts`
- `server/src/tests/helpers/testDb.ts` — test harness: migrate + truncate
- `server/src/tests/data/businesses.test.ts`
- `server/src/tests/data/scoping.test.ts`

**Modify:**
- `server/src/types.ts` — add `Business`, `NewBusiness`, `EventRecord`
- `server/src/data/db.ts` — replace lowdb internals, keep `db` export shape, add `businessId` params
- `server/src/data/seed.ts` — seed a default business, scope seed rows to it
- `server/src/index.ts` — run migrations before seeding
- `server/src/api/server.ts` — resolve `businessId` per request, add `/api/businesses`
- `server/src/core/orchestrator.ts` — thread `businessId` from task payloads
- `server/src/providers/operations/crm.ts` — accept `businessId`
- `server/package.json` — add `pg`, `@types/pg`, `migrate` script
- `.env.example` — document `DATABASE_URL`, `DATABASE_URL_TEST`, `DEFAULT_BUSINESS_SLUG`

**Delete (final task only, after everything passes):**
- `server/data.json` — the lowdb file
- `lowdb` dependency

---

### Task 1: Postgres connection + migration runner

**Files:**
- Create: `server/src/data/pg.ts`
- Create: `server/src/data/migrate.ts`
- Create: `server/migrations/001_init.sql`
- Modify: `server/package.json`
- Modify: `.env.example`
- Test: `server/src/tests/data/migrate.test.ts`

**Interfaces:**
- Consumes: nothing (first task)
- Produces:
  - `pool: Pool` and `query<T>(sql: string, params?: unknown[]): Promise<T[]>` from `data/pg.js`
  - `queryOne<T>(sql: string, params?: unknown[]): Promise<T | null>` from `data/pg.js`
  - `withTransaction<T>(fn: (q: Querier) => Promise<T>): Promise<T>` from `data/pg.js`
  - `runMigrations(): Promise<string[]>` from `data/migrate.js` — returns filenames applied this run
  - `closePool(): Promise<void>` from `data/pg.js`

- [ ] **Step 1: Install dependencies**

```bash
cd server
npm install pg@^8.13.1
npm install --save-dev @types/pg@^8.11.10
```

- [ ] **Step 2: Write the failing test**

Create `server/src/tests/data/migrate.test.ts`:

```typescript
import { describe, it, expect, afterAll } from "vitest";
import { runMigrations } from "../../data/migrate.js";
import { query, closePool } from "../../data/pg.js";

describe("migrations", () => {
  afterAll(async () => {
    await closePool();
  });

  it("creates the businesses table and is idempotent", async () => {
    const first = await runMigrations();
    expect(first).toContain("001_init.sql");

    const second = await runMigrations();
    expect(second).toEqual([]);

    const rows = await query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = 'public' ORDER BY table_name`,
    );
    const names = rows.map((r) => r.table_name);
    expect(names).toContain("businesses");
    expect(names).toContain("contacts");
    expect(names).toContain("schema_migrations");
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `cd server && DATABASE_URL=$DATABASE_URL_TEST npx vitest run src/tests/data/migrate.test.ts`
Expected: FAIL — `Cannot find module '../../data/migrate.js'`

- [ ] **Step 4: Write `server/src/data/pg.ts`**

```typescript
/**
 * Postgres connection pool and query helpers.
 *
 * The whole data layer goes through `query`/`queryOne`/`withTransaction`.
 * Values are always passed as parameters — never interpolated into SQL —
 * so injection is structurally impossible here.
 */
import pg from "pg";
import { createLogger } from "../logger.js";

const log = createLogger("data:pg");

/** Anything that can run a parameterised query: the pool or a transaction client. */
export interface Querier {
  query<T>(sql: string, params?: unknown[]): Promise<T[]>;
}

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  throw new Error(
    "DATABASE_URL is required. See .env.example, or start a local Postgres with the docker command in docs/superpowers/plans/2026-07-20-tenant-model-postgres.md",
  );
}

export const pool = new pg.Pool({
  connectionString,
  max: 10,
  idleTimeoutMillis: 30_000,
});

pool.on("error", (err: Error) => {
  log.error("idle client error", { error: err.message });
});

export async function query<T>(sql: string, params: unknown[] = []): Promise<T[]> {
  const res = await pool.query(sql, params);
  return res.rows as T[];
}

export async function queryOne<T>(sql: string, params: unknown[] = []): Promise<T | null> {
  const rows = await query<T>(sql, params);
  return rows[0] ?? null;
}

/** Run `fn` inside a transaction, rolling back on any throw. */
export async function withTransaction<T>(fn: (q: Querier) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const querier: Querier = {
      query: async <R>(sql: string, params: unknown[] = []) => {
        const res = await client.query(sql, params);
        return res.rows as R[];
      },
    };
    const result = await fn(querier);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function closePool(): Promise<void> {
  await pool.end();
}
```

- [ ] **Step 5: Write `server/migrations/001_init.sql`**

```sql
-- Businesses are the tenant root. Every other row hangs off one.
CREATE TABLE IF NOT EXISTS businesses (
  id          TEXT PRIMARY KEY,
  slug        TEXT NOT NULL UNIQUE,
  name        TEXT NOT NULL,
  timezone    TEXT NOT NULL DEFAULT 'UTC',
  status      TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS contacts (
  id           TEXT PRIMARY KEY,
  business_id  TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  email        TEXT,
  phone        TEXT,
  stage        TEXT NOT NULL CHECK (stage IN ('lead', 'prospect', 'customer', 'churned')),
  source       TEXT NOT NULL,
  tags         TEXT[] NOT NULL DEFAULT '{}',
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS contacts_business_idx ON contacts (business_id, created_at DESC);

CREATE TABLE IF NOT EXISTS reviews (
  id            TEXT PRIMARY KEY,
  business_id   TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  author        TEXT NOT NULL,
  rating        INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  text          TEXT NOT NULL,
  platform      TEXT NOT NULL CHECK (platform IN ('google', 'meta', 'other')),
  responded_at  TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS reviews_business_idx ON reviews (business_id, created_at DESC);

CREATE TABLE IF NOT EXISTS drafts (
  id           TEXT PRIMARY KEY,
  business_id  TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  title        TEXT NOT NULL,
  body         TEXT NOT NULL,
  channel      TEXT NOT NULL,
  tags         TEXT[] NOT NULL DEFAULT '{}',
  source       TEXT NOT NULL CHECK (source IN ('ai-writer', 'manual')),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS drafts_business_idx ON drafts (business_id, created_at DESC);

CREATE TABLE IF NOT EXISTS campaigns (
  id            TEXT PRIMARY KEY,
  business_id   TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  name          TEXT NOT NULL,
  platform      TEXT NOT NULL CHECK (platform IN ('meta-ads', 'google-ads')),
  objective     TEXT NOT NULL,
  daily_budget  NUMERIC(12, 2) NOT NULL,
  status        TEXT NOT NULL CHECK (status IN ('draft', 'active', 'paused', 'completed')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS campaigns_business_idx ON campaigns (business_id, created_at DESC);

CREATE TABLE IF NOT EXISTS events (
  id           TEXT PRIMARY KEY,
  business_id  TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  type         TEXT NOT NULL,
  data         JSONB NOT NULL DEFAULT '{}'::jsonb,
  at           TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS events_business_idx ON events (business_id, at DESC);
```

- [ ] **Step 6: Write `server/src/data/migrate.ts`**

```typescript
/**
 * Migration runner. Applies every .sql file in server/migrations in filename
 * order, inside a transaction, recording each in schema_migrations so reruns
 * are no-ops. Deliberately tiny — this codebase hand-rolls its tooling.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createLogger } from "../logger.js";
import { query, withTransaction } from "./pg.js";

const log = createLogger("data:migrate");

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.join(__dirname, "..", "..", "migrations");

async function ensureTable(): Promise<void> {
  await query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename    TEXT PRIMARY KEY,
      applied_at  TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);
}

/** Applies pending migrations. Returns the filenames applied on this run. */
export async function runMigrations(): Promise<string[]> {
  await ensureTable();

  const applied = await query<{ filename: string }>("SELECT filename FROM schema_migrations");
  const done = new Set(applied.map((r) => r.filename));

  const all = (await fs.readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith(".sql")).sort();
  const pending = all.filter((f) => !done.has(f));

  for (const filename of pending) {
    const sql = await fs.readFile(path.join(MIGRATIONS_DIR, filename), "utf8");
    await withTransaction(async (q) => {
      await q.query(sql);
      await q.query("INSERT INTO schema_migrations (filename) VALUES ($1)", [filename]);
    });
    log.info("migration applied", { filename });
  }

  if (pending.length === 0) log.info("no pending migrations");
  return pending;
}
```

- [ ] **Step 7: Add the migrate script**

In `server/package.json`, add to `"scripts"`:

```json
"migrate": "tsx -e \"import('./src/data/migrate.js').then(m => m.runMigrations()).then(f => { console.error('applied:', f); process.exit(0); })\""
```

- [ ] **Step 8: Document the env vars**

Append to `.env.example`:

```bash
# ── Database ──────────────────────────────────────────────────
# Postgres is now required. Start one locally with:
#   docker run --name marketing-pg -e POSTGRES_PASSWORD=devpass \
#     -e POSTGRES_USER=marketing -e POSTGRES_DB=marketing \
#     -p 5432:5432 -d postgres:16
DATABASE_URL=postgres://marketing:devpass@localhost:5432/marketing
# Separate database used by `npm test`. Truncated between tests.
DATABASE_URL_TEST=postgres://marketing:devpass@localhost:5432/marketing_test
# Slug of the business seeded on first boot and used when a request omits one.
DEFAULT_BUSINESS_SLUG=structure-webworks
```

- [ ] **Step 9: Run test to verify it passes**

Run: `cd server && DATABASE_URL=$DATABASE_URL_TEST npx vitest run src/tests/data/migrate.test.ts`
Expected: PASS, 1 test

- [ ] **Step 10: Commit**

```bash
git add server/src/data/pg.ts server/src/data/migrate.ts server/migrations/001_init.sql \
        server/src/tests/data/migrate.test.ts server/package.json server/package-lock.json .env.example
git commit -m "feat(data): add postgres pool and sql migration runner"
```

---

### Task 2: Business type + repository

**Files:**
- Modify: `server/src/types.ts`
- Create: `server/src/data/rows.ts`
- Create: `server/src/data/repos/businesses.ts`
- Create: `server/src/tests/helpers/testDb.ts`
- Test: `server/src/tests/data/businesses.test.ts`

**Interfaces:**
- Consumes: `query`, `queryOne` from `data/pg.js`; `runMigrations` from `data/migrate.js`
- Produces:
  - `Business`, `NewBusiness`, `EventRecord` types from `types.js`
  - `iso(value: Date | string | null): string | null` and `isoRequired(value: Date | string): string` from `data/rows.js`
  - `businesses` object from `data/repos/businesses.js` with `list()`, `get(id)`, `getBySlug(slug)`, `create(input)`
  - `resetTestDb(): Promise<void>` from `tests/helpers/testDb.js`

- [ ] **Step 1: Add the types**

In `server/src/types.ts`, insert immediately after the `// Marketing domain` banner comment (before `export type Channel`):

```typescript
/** A tenant. Every CRM record belongs to exactly one. */
export interface Business {
  id: string;
  /** URL-safe unique key, e.g. "structure-webworks". */
  slug: string;
  name: string;
  /** IANA timezone, e.g. "America/Toronto". */
  timezone: string;
  status: "active" | "paused";
  createdAt: string;
  updatedAt: string;
}

export type NewBusiness = Pick<Business, "name" | "slug"> &
  Partial<Pick<Business, "timezone" | "status">>;
```

And append at the end of the file:

```typescript
/** A row in the activity feed that backs analytics and the dashboard. */
export interface EventRecord {
  id: string;
  type: string;
  at: string;
  data: Record<string, unknown>;
}
```

- [ ] **Step 2: Write `server/src/data/rows.ts`**

```typescript
/**
 * Row-mapping helpers. Postgres returns Date objects for timestamptz, but the
 * domain types have always exposed ISO strings — these keep that contract.
 */
export function isoRequired(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export function iso(value: Date | string | null): string | null {
  return value === null ? null : isoRequired(value);
}
```

- [ ] **Step 3: Write the failing test**

Create `server/src/tests/data/businesses.test.ts`:

```typescript
import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { businesses } from "../../data/repos/businesses.js";
import { resetTestDb } from "../helpers/testDb.js";
import { closePool } from "../../data/pg.js";

describe("businesses repository", () => {
  beforeEach(async () => {
    await resetTestDb();
  });

  afterAll(async () => {
    await closePool();
  });

  it("creates a business and reads it back by id and slug", async () => {
    const created = await businesses.create({ name: "Acme Dental", slug: "acme-dental" });

    expect(created.id).toBeTruthy();
    expect(created.slug).toBe("acme-dental");
    expect(created.status).toBe("active");
    expect(created.timezone).toBe("UTC");
    expect(typeof created.createdAt).toBe("string");

    const byId = await businesses.get(created.id);
    expect(byId?.name).toBe("Acme Dental");

    const bySlug = await businesses.getBySlug("acme-dental");
    expect(bySlug?.id).toBe(created.id);
  });

  it("returns null for a slug that does not exist", async () => {
    expect(await businesses.getBySlug("nope")).toBeNull();
  });

  it("rejects a duplicate slug", async () => {
    await businesses.create({ name: "First", slug: "dupe" });
    await expect(businesses.create({ name: "Second", slug: "dupe" })).rejects.toThrow();
  });

  it("lists businesses newest first", async () => {
    await businesses.create({ name: "One", slug: "one" });
    await businesses.create({ name: "Two", slug: "two" });

    const all = await businesses.list();
    expect(all.map((b) => b.slug)).toEqual(["two", "one"]);
  });
});
```

- [ ] **Step 4: Write the test harness**

Create `server/src/tests/helpers/testDb.ts`:

```typescript
/**
 * Test database harness. Runs migrations once, then truncates all tenant
 * tables before each test. Guards against ever pointing at a non-test database.
 */
import { query } from "../../data/pg.js";
import { runMigrations } from "../../data/migrate.js";

let migrated = false;

export async function resetTestDb(): Promise<void> {
  const url = process.env.DATABASE_URL ?? "";
  if (!url.includes("test")) {
    throw new Error(
      `Refusing to truncate: DATABASE_URL does not look like a test database (${url}). ` +
        "Run tests with DATABASE_URL set to DATABASE_URL_TEST.",
    );
  }

  if (!migrated) {
    await runMigrations();
    migrated = true;
  }

  // CASCADE clears the child tables via their FKs; RESTART IDENTITY is harmless
  // here since ids are application-generated.
  await query("TRUNCATE businesses RESTART IDENTITY CASCADE");
}
```

- [ ] **Step 5: Point Vitest at the test database**

Create `server/vitest.config.ts`:

```typescript
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    env: {
      DATABASE_URL: process.env.DATABASE_URL_TEST ?? "",
    },
    // Repositories share one Postgres database; parallel files would truncate
    // each other's rows mid-test.
    fileParallelism: false,
  },
});
```

- [ ] **Step 6: Run test to verify it fails**

Run: `cd server && npx vitest run src/tests/data/businesses.test.ts`
Expected: FAIL — `Cannot find module '../../data/repos/businesses.js'`

- [ ] **Step 7: Write `server/src/data/repos/businesses.ts`**

```typescript
/**
 * Business (tenant) repository. The root entity — everything else is scoped
 * to a row in this table.
 */
import { nanoid } from "nanoid";
import { query, queryOne } from "../pg.js";
import { isoRequired } from "../rows.js";
import type { Business, NewBusiness } from "../../types.js";

interface BusinessRow {
  id: string;
  slug: string;
  name: string;
  timezone: string;
  status: "active" | "paused";
  created_at: Date;
  updated_at: Date;
}

function toBusiness(row: BusinessRow): Business {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    timezone: row.timezone,
    status: row.status,
    createdAt: isoRequired(row.created_at),
    updatedAt: isoRequired(row.updated_at),
  };
}

const COLUMNS = "id, slug, name, timezone, status, created_at, updated_at";

export const businesses = {
  async list(): Promise<Business[]> {
    const rows = await query<BusinessRow>(
      `SELECT ${COLUMNS} FROM businesses ORDER BY created_at DESC`,
    );
    return rows.map(toBusiness);
  },

  async get(id: string): Promise<Business | null> {
    const row = await queryOne<BusinessRow>(
      `SELECT ${COLUMNS} FROM businesses WHERE id = $1`,
      [id],
    );
    return row ? toBusiness(row) : null;
  },

  async getBySlug(slug: string): Promise<Business | null> {
    const row = await queryOne<BusinessRow>(
      `SELECT ${COLUMNS} FROM businesses WHERE slug = $1`,
      [slug],
    );
    return row ? toBusiness(row) : null;
  },

  async create(input: NewBusiness): Promise<Business> {
    const row = await queryOne<BusinessRow>(
      `INSERT INTO businesses (id, slug, name, timezone, status)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING ${COLUMNS}`,
      [nanoid(), input.slug, input.name, input.timezone ?? "UTC", input.status ?? "active"],
    );
    if (!row) throw new Error("business insert returned no row");
    return toBusiness(row);
  },
};
```

- [ ] **Step 8: Run test to verify it passes**

Run: `cd server && npx vitest run src/tests/data/businesses.test.ts`
Expected: PASS, 4 tests

- [ ] **Step 9: Commit**

```bash
git add server/src/types.ts server/src/data/rows.ts server/src/data/repos/businesses.ts \
        server/src/tests/helpers/testDb.ts server/src/tests/data/businesses.test.ts server/vitest.config.ts
git commit -m "feat(data): add Business entity and repository"
```

---

### Task 3: Scoped repositories for the five existing collections

**Files:**
- Create: `server/src/data/repos/contacts.ts`
- Create: `server/src/data/repos/reviews.ts`
- Create: `server/src/data/repos/drafts.ts`
- Create: `server/src/data/repos/campaigns.ts`
- Create: `server/src/data/repos/events.ts`
- Test: `server/src/tests/data/scoping.test.ts`

**Interfaces:**
- Consumes: `query`, `queryOne` from `data/pg.js`; `iso`, `isoRequired` from `data/rows.js`; `businesses` from `data/repos/businesses.js`
- Produces (all take `businessId` first):
  - `contacts.list(businessId)`, `contacts.upsert(businessId, input)`
  - `reviews.list(businessId)`, `reviews.add(businessId, review)`, `reviews.markResponded(businessId, id)`
  - `drafts.list(businessId)`, `drafts.add(businessId, draft)`
  - `campaigns.list(businessId)`, `campaigns.add(businessId, campaign)`
  - `events.log(businessId, type, data)`, `events.list(businessId, limit)`

- [ ] **Step 1: Write the failing test**

Create `server/src/tests/data/scoping.test.ts`:

```typescript
import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { businesses } from "../../data/repos/businesses.js";
import { contacts } from "../../data/repos/contacts.js";
import { reviews } from "../../data/repos/reviews.js";
import { events } from "../../data/repos/events.js";
import { resetTestDb } from "../helpers/testDb.js";
import { closePool } from "../../data/pg.js";
import type { Business } from "../../types.js";

describe("tenant scoping", () => {
  let alpha: Business;
  let beta: Business;

  beforeEach(async () => {
    await resetTestDb();
    alpha = await businesses.create({ name: "Alpha", slug: "alpha" });
    beta = await businesses.create({ name: "Beta", slug: "beta" });
  });

  afterAll(async () => {
    await closePool();
  });

  it("never returns another business's contacts", async () => {
    await contacts.upsert(alpha.id, {
      name: "Alpha Person",
      email: "a@example.com",
      phone: null,
      stage: "lead",
      source: "google",
      tags: [],
    });
    await contacts.upsert(beta.id, {
      name: "Beta Person",
      email: "b@example.com",
      phone: null,
      stage: "lead",
      source: "google",
      tags: [],
    });

    const alphaList = await contacts.list(alpha.id);
    expect(alphaList).toHaveLength(1);
    expect(alphaList[0].name).toBe("Alpha Person");

    const betaList = await contacts.list(beta.id);
    expect(betaList).toHaveLength(1);
    expect(betaList[0].name).toBe("Beta Person");
  });

  it("upsert updates in place without crossing businesses", async () => {
    const created = await contacts.upsert(alpha.id, {
      name: "Original",
      email: null,
      phone: null,
      stage: "lead",
      source: "google",
      tags: [],
    });

    const updated = await contacts.upsert(alpha.id, {
      id: created.id,
      name: "Renamed",
      email: null,
      phone: null,
      stage: "customer",
      source: "google",
      tags: ["vip"],
    });

    expect(updated.id).toBe(created.id);
    expect(updated.name).toBe("Renamed");
    expect(updated.stage).toBe("customer");
    expect(updated.tags).toEqual(["vip"]);
    expect(await contacts.list(alpha.id)).toHaveLength(1);
  });

  it("will not mark another business's review as responded", async () => {
    const r = await reviews.add(alpha.id, {
      author: "Someone",
      rating: 5,
      text: "Great",
      platform: "google",
      respondedAt: null,
    });

    await reviews.markResponded(beta.id, r.id);
    const stillOpen = (await reviews.list(alpha.id))[0];
    expect(stillOpen.respondedAt).toBeNull();

    await reviews.markResponded(alpha.id, r.id);
    const nowClosed = (await reviews.list(alpha.id))[0];
    expect(nowClosed.respondedAt).not.toBeNull();
  });

  it("scopes events and returns them newest first", async () => {
    await events.log(alpha.id, "social.publish", { ok: true });
    await events.log(alpha.id, "email.sent", { ok: false });
    await events.log(beta.id, "social.publish", { ok: true });

    const alphaEvents = await events.list(alpha.id, 10);
    expect(alphaEvents).toHaveLength(2);
    expect(alphaEvents[0].type).toBe("email.sent");
    expect(alphaEvents[0].data).toEqual({ ok: false });

    expect(await events.list(beta.id, 10)).toHaveLength(1);
  });

  it("cascades deletes when a business is removed", async () => {
    await contacts.upsert(alpha.id, {
      name: "Doomed",
      email: null,
      phone: null,
      stage: "lead",
      source: "google",
      tags: [],
    });

    const { query } = await import("../../data/pg.js");
    await query("DELETE FROM businesses WHERE id = $1", [alpha.id]);

    const remaining = await query("SELECT id FROM contacts WHERE business_id = $1", [alpha.id]);
    expect(remaining).toHaveLength(0);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && npx vitest run src/tests/data/scoping.test.ts`
Expected: FAIL — `Cannot find module '../../data/repos/contacts.js'`

- [ ] **Step 3: Write `server/src/data/repos/contacts.ts`**

```typescript
/** Contacts, scoped to a business. */
import { nanoid } from "nanoid";
import { query, queryOne } from "../pg.js";
import { isoRequired } from "../rows.js";
import type { Contact } from "../../types.js";

interface ContactRow {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  stage: Contact["stage"];
  source: string;
  tags: string[];
  created_at: Date;
  updated_at: Date;
}

function toContact(row: ContactRow): Contact {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    phone: row.phone,
    stage: row.stage,
    source: row.source,
    tags: row.tags,
    createdAt: isoRequired(row.created_at),
    updatedAt: isoRequired(row.updated_at),
  };
}

const COLUMNS = "id, name, email, phone, stage, source, tags, created_at, updated_at";

export type ContactInput = Omit<Contact, "id" | "createdAt" | "updatedAt"> & { id?: string };

export const contacts = {
  async list(businessId: string): Promise<Contact[]> {
    const rows = await query<ContactRow>(
      `SELECT ${COLUMNS} FROM contacts WHERE business_id = $1 ORDER BY created_at DESC`,
      [businessId],
    );
    return rows.map(toContact);
  },

  /**
   * Insert, or update when `id` is supplied. The business_id is in both the
   * conflict target's WHERE and the INSERT, so a caller cannot update another
   * tenant's row by guessing an id.
   */
  async upsert(businessId: string, input: ContactInput): Promise<Contact> {
    const row = await queryOne<ContactRow>(
      `INSERT INTO contacts (id, business_id, name, email, phone, stage, source, tags)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (id) DO UPDATE SET
         name       = EXCLUDED.name,
         email      = EXCLUDED.email,
         phone      = EXCLUDED.phone,
         stage      = EXCLUDED.stage,
         source     = EXCLUDED.source,
         tags       = EXCLUDED.tags,
         updated_at = now()
       WHERE contacts.business_id = $2
       RETURNING ${COLUMNS}`,
      [
        input.id ?? nanoid(),
        businessId,
        input.name,
        input.email ?? null,
        input.phone ?? null,
        input.stage,
        input.source,
        input.tags ?? [],
      ],
    );
    if (!row) throw new Error("contact upsert affected no row (wrong business?)");
    return toContact(row);
  },
};
```

- [ ] **Step 4: Write `server/src/data/repos/reviews.ts`**

```typescript
/** Reviews, scoped to a business. */
import { nanoid } from "nanoid";
import { query, queryOne } from "../pg.js";
import { iso, isoRequired } from "../rows.js";
import type { Review } from "../../types.js";

interface ReviewRow {
  id: string;
  author: string;
  rating: number;
  text: string;
  platform: Review["platform"];
  responded_at: Date | null;
  created_at: Date;
}

function toReview(row: ReviewRow): Review {
  return {
    id: row.id,
    author: row.author,
    rating: row.rating,
    text: row.text,
    platform: row.platform,
    respondedAt: iso(row.responded_at),
    createdAt: isoRequired(row.created_at),
  };
}

const COLUMNS = "id, author, rating, text, platform, responded_at, created_at";

export type ReviewInput = Omit<Review, "id" | "createdAt">;

export const reviews = {
  async list(businessId: string): Promise<Review[]> {
    const rows = await query<ReviewRow>(
      `SELECT ${COLUMNS} FROM reviews WHERE business_id = $1 ORDER BY created_at DESC`,
      [businessId],
    );
    return rows.map(toReview);
  },

  async add(businessId: string, input: ReviewInput): Promise<Review> {
    const row = await queryOne<ReviewRow>(
      `INSERT INTO reviews (id, business_id, author, rating, text, platform, responded_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING ${COLUMNS}`,
      [nanoid(), businessId, input.author, input.rating, input.text, input.platform, input.respondedAt],
    );
    if (!row) throw new Error("review insert returned no row");
    return toReview(row);
  },

  async markResponded(businessId: string, id: string): Promise<void> {
    await query(
      "UPDATE reviews SET responded_at = now() WHERE id = $1 AND business_id = $2",
      [id, businessId],
    );
  },
};
```

- [ ] **Step 5: Write `server/src/data/repos/drafts.ts`**

```typescript
/** Content drafts, scoped to a business. */
import { nanoid } from "nanoid";
import { query, queryOne } from "../pg.js";
import { isoRequired } from "../rows.js";
import type { Channel, ContentDraft } from "../../types.js";

interface DraftRow {
  id: string;
  title: string;
  body: string;
  channel: Channel;
  tags: string[];
  source: ContentDraft["source"];
  created_at: Date;
}

function toDraft(row: DraftRow): ContentDraft {
  return {
    id: row.id,
    title: row.title,
    body: row.body,
    channel: row.channel,
    tags: row.tags,
    source: row.source,
    createdAt: isoRequired(row.created_at),
  };
}

const COLUMNS = "id, title, body, channel, tags, source, created_at";

export type DraftInput = Omit<ContentDraft, "id" | "createdAt">;

export const drafts = {
  async list(businessId: string): Promise<ContentDraft[]> {
    const rows = await query<DraftRow>(
      `SELECT ${COLUMNS} FROM drafts WHERE business_id = $1 ORDER BY created_at DESC`,
      [businessId],
    );
    return rows.map(toDraft);
  },

  async add(businessId: string, input: DraftInput): Promise<ContentDraft> {
    const row = await queryOne<DraftRow>(
      `INSERT INTO drafts (id, business_id, title, body, channel, tags, source)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING ${COLUMNS}`,
      [nanoid(), businessId, input.title, input.body, input.channel, input.tags ?? [], input.source],
    );
    if (!row) throw new Error("draft insert returned no row");
    return toDraft(row);
  },
};
```

- [ ] **Step 6: Write `server/src/data/repos/campaigns.ts`**

```typescript
/** Ad campaigns, scoped to a business. */
import { nanoid } from "nanoid";
import { query, queryOne } from "../pg.js";
import { isoRequired } from "../rows.js";
import type { Campaign } from "../../types.js";

interface CampaignRow {
  id: string;
  name: string;
  platform: Campaign["platform"];
  objective: string;
  daily_budget: string; // NUMERIC arrives as a string from node-postgres
  status: Campaign["status"];
  created_at: Date;
}

function toCampaign(row: CampaignRow): Campaign {
  return {
    id: row.id,
    name: row.name,
    platform: row.platform,
    objective: row.objective,
    dailyBudget: Number(row.daily_budget),
    status: row.status,
    createdAt: isoRequired(row.created_at),
  };
}

const COLUMNS = "id, name, platform, objective, daily_budget, status, created_at";

export type CampaignInput = Omit<Campaign, "id" | "createdAt">;

export const campaigns = {
  async list(businessId: string): Promise<Campaign[]> {
    const rows = await query<CampaignRow>(
      `SELECT ${COLUMNS} FROM campaigns WHERE business_id = $1 ORDER BY created_at DESC`,
      [businessId],
    );
    return rows.map(toCampaign);
  },

  async add(businessId: string, input: CampaignInput): Promise<Campaign> {
    const row = await queryOne<CampaignRow>(
      `INSERT INTO campaigns (id, business_id, name, platform, objective, daily_budget, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING ${COLUMNS}`,
      [nanoid(), businessId, input.name, input.platform, input.objective, input.dailyBudget, input.status],
    );
    if (!row) throw new Error("campaign insert returned no row");
    return toCampaign(row);
  },
};
```

- [ ] **Step 7: Write `server/src/data/repos/events.ts`**

```typescript
/** Activity events, scoped to a business. Feeds analytics and the dashboard. */
import { nanoid } from "nanoid";
import { query, queryOne } from "../pg.js";
import { isoRequired } from "../rows.js";
import type { EventRecord } from "../../types.js";

interface EventRow {
  id: string;
  type: string;
  data: Record<string, unknown>;
  at: Date;
}

function toEvent(row: EventRow): EventRecord {
  return {
    id: row.id,
    type: row.type,
    data: row.data,
    at: isoRequired(row.at),
  };
}

export const events = {
  async log(businessId: string, type: string, data: Record<string, unknown>): Promise<void> {
    await queryOne(
      `INSERT INTO events (id, business_id, type, data)
       VALUES ($1, $2, $3, $4::jsonb)
       RETURNING id`,
      [nanoid(), businessId, type, JSON.stringify(data)],
    );
  },

  async list(businessId: string, limit = 100): Promise<EventRecord[]> {
    const rows = await query<EventRow>(
      `SELECT id, type, data, at FROM events
       WHERE business_id = $1 ORDER BY at DESC LIMIT $2`,
      [businessId, limit],
    );
    return rows.map(toEvent);
  },
};
```

- [ ] **Step 8: Run test to verify it passes**

Run: `cd server && npx vitest run src/tests/data/scoping.test.ts`
Expected: PASS, 5 tests

- [ ] **Step 9: Commit**

```bash
git add server/src/data/repos/ server/src/tests/data/scoping.test.ts
git commit -m "feat(data): add business-scoped repositories for all CRM entities"
```

---

### Task 4: Replace the lowdb `db` façade

**Files:**
- Modify: `server/src/data/db.ts` (full rewrite — replaces lines 1-149)
- Test: `server/src/tests/data/db.test.ts`

**Interfaces:**
- Consumes: all five repos from `data/repos/*.js`; `businesses` from `data/repos/businesses.js`
- Produces: the `db` object from `data/db.js`, with these exact signatures:
  - `db.businesses` — re-export of the businesses repo
  - `db.listContacts(businessId)`, `db.upsertContact(businessId, input)`
  - `db.listReviews(businessId)`, `db.addReview(businessId, review)`, `db.markReviewResponded(businessId, id)`
  - `db.listDrafts(businessId)`, `db.addDraft(businessId, draft)`
  - `db.listCampaigns(businessId)`, `db.addCampaign(businessId, campaign)`
  - `db.logEvent(businessId, type, data)`, `db.listEvents(businessId, limit?)`
  - `dbBackend(): "postgres"`

- [ ] **Step 1: Write the failing test**

Create `server/src/tests/data/db.test.ts`:

```typescript
import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { db, dbBackend } from "../../data/db.js";
import { resetTestDb } from "../helpers/testDb.js";
import { closePool } from "../../data/pg.js";

describe("db facade", () => {
  beforeEach(async () => {
    await resetTestDb();
  });

  afterAll(async () => {
    await closePool();
  });

  it("reports the postgres backend", () => {
    expect(dbBackend()).toBe("postgres");
  });

  it("round-trips every entity through the facade", async () => {
    const biz = await db.businesses.create({ name: "Facade Co", slug: "facade-co" });

    await db.upsertContact(biz.id, {
      name: "Person",
      email: null,
      phone: null,
      stage: "lead",
      source: "google",
      tags: [],
    });
    await db.addReview(biz.id, {
      author: "A",
      rating: 5,
      text: "Nice",
      platform: "google",
      respondedAt: null,
    });
    await db.addDraft(biz.id, {
      title: "T",
      body: "B",
      channel: "instagram",
      tags: [],
      source: "ai-writer",
    });
    await db.addCampaign(biz.id, {
      name: "C",
      platform: "meta-ads",
      objective: "REACH",
      dailyBudget: 25.5,
      status: "paused",
    });
    await db.logEvent(biz.id, "test.event", { n: 1 });

    expect(await db.listContacts(biz.id)).toHaveLength(1);
    expect(await db.listReviews(biz.id)).toHaveLength(1);
    expect(await db.listDrafts(biz.id)).toHaveLength(1);

    const camps = await db.listCampaigns(biz.id);
    expect(camps[0].dailyBudget).toBe(25.5);

    const evts = await db.listEvents(biz.id);
    expect(evts[0].type).toBe("test.event");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && npx vitest run src/tests/data/db.test.ts`
Expected: FAIL — `db.businesses is not a function` or a type error on the extra argument

- [ ] **Step 3: Rewrite `server/src/data/db.ts`**

Replace the entire file contents with:

```typescript
/**
 * CRM Database — Postgres-backed, multi-tenant.
 *
 * This is a thin façade over the per-entity repositories in ./repos. It exists
 * so callers keep depending on one `db` object rather than six imports.
 *
 * Every method takes `businessId` first. That is deliberate: an unscoped read
 * is a compile error, not a silent cross-tenant leak.
 */
import { businesses } from "./repos/businesses.js";
import { contacts, type ContactInput } from "./repos/contacts.js";
import { reviews, type ReviewInput } from "./repos/reviews.js";
import { drafts, type DraftInput } from "./repos/drafts.js";
import { campaigns, type CampaignInput } from "./repos/campaigns.js";
import { events } from "./repos/events.js";
import type { Campaign, Contact, ContentDraft, EventRecord, Review } from "../types.js";

export const db = {
  /** Tenant root. Not business-scoped, for obvious reasons. */
  businesses,

  // ── Contacts ────────────────────────────────────────────────
  listContacts(businessId: string): Promise<Contact[]> {
    return contacts.list(businessId);
  },
  upsertContact(businessId: string, input: ContactInput): Promise<Contact> {
    return contacts.upsert(businessId, input);
  },

  // ── Reviews ─────────────────────────────────────────────────
  listReviews(businessId: string): Promise<Review[]> {
    return reviews.list(businessId);
  },
  addReview(businessId: string, input: ReviewInput): Promise<Review> {
    return reviews.add(businessId, input);
  },
  markReviewResponded(businessId: string, id: string): Promise<void> {
    return reviews.markResponded(businessId, id);
  },

  // ── Content drafts ──────────────────────────────────────────
  listDrafts(businessId: string): Promise<ContentDraft[]> {
    return drafts.list(businessId);
  },
  addDraft(businessId: string, input: DraftInput): Promise<ContentDraft> {
    return drafts.add(businessId, input);
  },

  // ── Campaigns ───────────────────────────────────────────────
  listCampaigns(businessId: string): Promise<Campaign[]> {
    return campaigns.list(businessId);
  },
  addCampaign(businessId: string, input: CampaignInput): Promise<Campaign> {
    return campaigns.add(businessId, input);
  },

  // ── Events (activity feed / analytics source) ───────────────
  logEvent(businessId: string, type: string, data: Record<string, unknown>): Promise<void> {
    return events.log(businessId, type, data);
  },
  listEvents(businessId: string, limit = 100): Promise<EventRecord[]> {
    return events.list(businessId, limit);
  },
};

export function dbBackend(): "postgres" {
  return "postgres";
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && npx vitest run src/tests/data/db.test.ts`
Expected: PASS, 2 tests

- [ ] **Step 5: Confirm the blast radius via the type checker**

Run: `cd server && npm run typecheck`
Expected: FAIL, with errors **only** in `src/data/seed.ts`, `src/api/server.ts`, `src/core/orchestrator.ts`, and `src/providers/operations/crm.ts` — every one an "Expected 2 arguments, but got 1" style error. This is the intended signal: those four files are Task 5 and 6. If an error appears in any *other* file, stop and investigate before continuing.

- [ ] **Step 6: Commit**

```bash
git add server/src/data/db.ts server/src/tests/data/db.test.ts
git commit -m "refactor(data): make db facade postgres-backed and business-scoped"
```

---

### Task 5: Seed a default business and scope seed data

**Files:**
- Modify: `server/src/data/seed.ts` (full rewrite)
- Modify: `server/src/index.ts:1-40`
- Modify: `server/src/config.ts` — add `defaultBusinessSlug`
- Test: `server/src/tests/data/seed.test.ts`

**Interfaces:**
- Consumes: `db` from `data/db.js`; `runMigrations` from `data/migrate.js`
- Produces: `seed(): Promise<Business>` from `data/seed.js` — returns the default business, creating it if absent. Idempotent.

- [ ] **Step 1: Add the config value**

In `server/src/config.ts`, inside the exported `config` object, add:

```typescript
  defaultBusinessSlug: process.env.DEFAULT_BUSINESS_SLUG ?? "structure-webworks",
```

- [ ] **Step 2: Write the failing test**

Create `server/src/tests/data/seed.test.ts`:

```typescript
import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { seed } from "../../data/seed.js";
import { db } from "../../data/db.js";
import { resetTestDb } from "../helpers/testDb.js";
import { closePool } from "../../data/pg.js";

describe("seed", () => {
  beforeEach(async () => {
    await resetTestDb();
  });

  afterAll(async () => {
    await closePool();
  });

  it("creates a default business with scoped demo data", async () => {
    const biz = await seed();

    expect(biz.slug).toBe("structure-webworks");
    expect(await db.listContacts(biz.id)).toHaveLength(6);
    expect(await db.listReviews(biz.id)).toHaveLength(3);
    expect(await db.listCampaigns(biz.id)).toHaveLength(2);
  });

  it("is idempotent — a second run adds nothing", async () => {
    const first = await seed();
    const second = await seed();

    expect(second.id).toBe(first.id);
    expect(await db.listContacts(first.id)).toHaveLength(6);
    expect(await db.businesses.list()).toHaveLength(1);
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `cd server && npx vitest run src/tests/data/seed.test.ts`
Expected: FAIL — seed does not return a Business

- [ ] **Step 4: Rewrite `server/src/data/seed.ts`**

Replace the entire file contents with:

```typescript
/**
 * Seed data so the dashboard shows a realistic picture on first boot.
 *
 * Idempotent in two senses: the default business is created only if its slug
 * is absent, and demo rows are only inserted when that business has none.
 */
import { config } from "../config.js";
import { createLogger } from "../logger.js";
import { db } from "./db.js";
import type { Business } from "../types.js";

const log = createLogger("data:seed");

const now = new Date();
const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000).toISOString();

const CONTACTS = [
  { name: "Amara Okafor", email: "amara@example.com", phone: "+14165550101", stage: "customer" as const, source: "google", tags: ["repeat"] },
  { name: "Liam Chen", email: "liam@example.com", phone: "+14165550102", stage: "prospect" as const, source: "instagram", tags: [] },
  { name: "Sofia Rossi", email: "sofia@example.com", phone: null, stage: "lead" as const, source: "meta-ads", tags: ["hot"] },
  { name: "Noah Patel", email: null, phone: "+14165550104", stage: "customer" as const, source: "referral", tags: [] },
  { name: "Emma Dubois", email: "emma@example.com", phone: "+14165550105", stage: "lead" as const, source: "tiktok", tags: [] },
  { name: "Kofi Mensah", email: "kofi@example.com", phone: "+14165550106", stage: "churned" as const, source: "google", tags: ["winback"] },
];

const REVIEWS = [
  { author: "Amara O.", rating: 5, text: "Fantastic local service, highly recommend!", platform: "google" as const, respondedAt: daysAgo(3) },
  { author: "Liam C.", rating: 4, text: "Great work, quick turnaround.", platform: "google" as const, respondedAt: null },
  { author: "Sofia R.", rating: 5, text: "Best in Toronto. The team really cares.", platform: "meta" as const, respondedAt: null },
];

const CAMPAIGNS = [
  { name: "Summer Local Awareness", platform: "meta-ads" as const, objective: "REACH", dailyBudget: 40, status: "active" as const },
  { name: "Search — Web Design Toronto", platform: "google-ads" as const, objective: "LEADS", dailyBudget: 55, status: "active" as const },
];

/** Ensures the default business exists and has demo data. Returns it. */
export async function seed(): Promise<Business> {
  const slug = config.defaultBusinessSlug;

  const existing = await db.businesses.getBySlug(slug);
  const business =
    existing ??
    (await db.businesses.create({
      name: "Structure Webworks",
      slug,
      timezone: "America/Toronto",
    }));

  if (!existing) log.info("default business created", { slug, id: business.id });

  if ((await db.listContacts(business.id)).length === 0) {
    for (const c of CONTACTS) await db.upsertContact(business.id, c);
  }
  if ((await db.listReviews(business.id)).length === 0) {
    for (const r of REVIEWS) await db.addReview(business.id, r);
  }
  if ((await db.listCampaigns(business.id)).length === 0) {
    for (const c of CAMPAIGNS) await db.addCampaign(business.id, c);
  }

  return business;
}
```

- [ ] **Step 5: Run migrations at boot**

In `server/src/index.ts`, add the import alongside the existing ones:

```typescript
import { runMigrations } from "./data/migrate.js";
```

Then, in the boot sequence, call `runMigrations()` immediately before the existing `seed()` call:

```typescript
  await runMigrations();
  await seed();
```

- [ ] **Step 6: Run test to verify it passes**

Run: `cd server && npx vitest run src/tests/data/seed.test.ts`
Expected: PASS, 2 tests

- [ ] **Step 7: Commit**

```bash
git add server/src/data/seed.ts server/src/index.ts server/src/config.ts server/src/tests/data/seed.test.ts
git commit -m "feat(data): seed a default business and scope demo data to it"
```

---

### Task 6: Thread `businessId` through the API, orchestrator, and CRM provider

**Files:**
- Create: `server/src/api/middleware/business.ts`
- Modify: `server/src/api/server.ts`
- Modify: `server/src/core/orchestrator.ts`
- Modify: `server/src/core/webhooks/router.ts`
- Modify: `server/src/providers/operations/crm.ts`
- Modify: `server/src/data/analytics.ts`
- Modify: `server/src/data/reports.ts`
- Modify: `server/src/api/schemas.ts`
- Test: `server/src/tests/api/business.test.ts`

**Interfaces:**
- Consumes: `db` from `data/db.js`; `config` from `config.js`
- Produces:
  - `resolveBusiness` Express middleware from `api/middleware/business.js`, which sets `req.businessId: string` and responds `404 {"error":"unknown business"}` when the header/query names a slug that does not exist
  - `getBusinessId(req): string` helper from the same module
  - `GET /api/businesses` and `POST /api/businesses` routes

- [ ] **Step 1: Write the failing test**

Create `server/src/tests/api/business.test.ts`:

```typescript
import { describe, it, expect, beforeEach, afterAll } from "vitest";
import request from "supertest";
import { createServer } from "../../api/server.js";
import { seed } from "../../data/seed.js";
import { db } from "../../data/db.js";
import { resetTestDb } from "../helpers/testDb.js";
import { closePool } from "../../data/pg.js";

const KEY = process.env.API_KEY ?? "test-api-key-at-least-32-characters-long";

describe("business resolution", () => {
  beforeEach(async () => {
    await resetTestDb();
    await seed();
  });

  afterAll(async () => {
    await closePool();
  });

  it("lists businesses", async () => {
    const res = await request(createServer()).get("/api/businesses").set("x-api-key", KEY);
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].slug).toBe("structure-webworks");
  });

  it("defaults to the configured business when no header is sent", async () => {
    const res = await request(createServer()).get("/api/contacts").set("x-api-key", KEY);
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(6);
  });

  it("returns only the named business's data", async () => {
    const other = await db.businesses.create({ name: "Empty Co", slug: "empty-co" });

    const res = await request(createServer())
      .get("/api/contacts")
      .set("x-api-key", KEY)
      .set("x-business", other.slug);

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(0);
  });

  it("404s on an unknown business slug", async () => {
    const res = await request(createServer())
      .get("/api/contacts")
      .set("x-api-key", KEY)
      .set("x-business", "does-not-exist");

    expect(res.status).toBe(404);
    expect(res.body.error).toBe("unknown business");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && npx vitest run src/tests/api/business.test.ts`
Expected: FAIL — 404 on `/api/businesses`

- [ ] **Step 3: Write `server/src/api/middleware/business.ts`**

```typescript
/**
 * Resolves which business a request targets.
 *
 * Order: `x-business` header, then `?business=` query, then the configured
 * default. The value is a slug, never an internal id — ids stay server-side.
 *
 * This runs after requireApiKey, so the caller is already trusted; the 404
 * here is a correctness signal, not an authorization boundary. Authorization
 * arrives with the user model in a later plan.
 */
import type { NextFunction, Request, Response } from "express";
import { config } from "../../config.js";
import { createLogger } from "../../logger.js";
import { db } from "../../data/db.js";

const log = createLogger("api:business");

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      businessId?: string;
    }
  }
}

export async function resolveBusiness(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const header = req.get("x-business");
  const fromQuery = typeof req.query.business === "string" ? req.query.business : undefined;
  const slug = header ?? fromQuery ?? config.defaultBusinessSlug;

  const business = await db.businesses.getBySlug(slug);
  if (!business) {
    log.warn("unknown business requested", { slug });
    res.status(404).json({ error: "unknown business" });
    return;
  }

  req.businessId = business.id;
  next();
}

/** Reads the id set by resolveBusiness. Throws if the middleware was skipped. */
export function getBusinessId(req: Request): string {
  const id = req.businessId;
  if (!id) throw new Error("resolveBusiness middleware did not run for this route");
  return id;
}
```

- [ ] **Step 4: Wire the middleware and add the routes**

In `server/src/api/server.ts`:

Add the imports:

```typescript
import { resolveBusiness, getBusinessId } from "./middleware/business.js";
```

Mount the middleware on the API router **after** the API-key middleware and **before** the data routes:

```typescript
app.use("/api", resolveBusiness);
```

Add the two business routes:

```typescript
  app.get("/api/businesses", async (_req, res) => {
    res.json({ data: await db.businesses.list() });
  });

  app.post("/api/businesses", async (req, res) => {
    const parsed = BusinessSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "invalid business", detail: parsed.error.flatten() });
      return;
    }
    const existing = await db.businesses.getBySlug(parsed.data.slug);
    if (existing) {
      res.status(409).json({ error: "slug already in use" });
      return;
    }
    res.status(201).json({ data: await db.businesses.create(parsed.data) });
  });
```

Then update each existing data route to pass the id. For example, the contacts route becomes:

```typescript
  app.get("/api/contacts", async (req, res) => {
    res.json({ data: await db.listContacts(getBusinessId(req)) });
  });
```

Apply the same change to `/api/reviews`, `/api/campaigns`, `/api/drafts`, `/api/events`, `/api/analytics`, and `/api/report` — each gains `getBusinessId(req)` as the first argument to its `db.*` or analytics call. The type checker from Task 4 Step 5 lists every site.

- [ ] **Step 5: Add the business schema**

In `server/src/api/schemas.ts`, add and export:

```typescript
export const BusinessSchema = z.object({
  name: z.string().min(1).max(200),
  slug: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "slug must be lowercase alphanumeric with single hyphens"),
  timezone: z.string().min(1).max(64).optional(),
  status: z.enum(["active", "paused"]).optional(),
});
```

- [ ] **Step 6: Thread `businessId` through task payloads**

In `server/src/api/schemas.ts`, add `businessId` to the base of every payload schema so queued work carries its tenant. Add this shared field and merge it into each entry of `PayloadSchemas`:

```typescript
/** Every task carries the business it acts on. Set by the API from the resolved request. */
const withBusiness = z.object({ businessId: z.string().min(1) });
```

Merge it into each payload schema, e.g.:

```typescript
"publish-social": withBusiness.merge(
  z.object({
    channel: z.enum(["meta", "instagram", "tiktok", "youtube", "buffer"]),
    message: z.string().min(1).max(5000),
    link: z.string().url().optional(),
    imageUrl: z.string().url().optional(),
    videoUrl: z.string().url().optional(),
  }),
),
```

Apply the same `withBusiness.merge(...)` wrapper to every other entry in `PayloadSchemas`.

In `POST /api/actions`, inject the resolved id into the payload before enqueueing:

```typescript
    const payload = { ...parsed.data.payload, businessId: getBusinessId(req) };
```

- [ ] **Step 7: Update the orchestrator handlers**

In `server/src/core/orchestrator.ts`, every handler now reads `businessId` off its payload and passes it to `db`. For example `publish-social` becomes:

```typescript
  queue.register<{ businessId: string; channel: Channel; message: string; link?: string }>(
    "publish-social",
    async (task) => {
      const { businessId, channel, message, link } = task.payload;
      const provider = socialFor(channel ?? "meta");
      const r =
        "publish" in provider
          ? await (provider as { publish: Function }).publish({ message, caption: message, text: message, link })
          : { ok: false, error: "provider has no publish()", data: null };
      await db.logEvent(businessId, "social.publish", { channel, ok: r.ok, externalId: r.externalId });
      await memory.add("action", `Published to ${channel}: ${message.slice(0, 80)}`, { channel, businessId });
      if (!r.ok) throw new Error(r.error ?? "publish failed");
      return r.data;
    },
  );
```

The remaining eight handlers, in full:

```typescript
  // ── Content generation ──────────────────────────────────────
  queue.register<{ businessId: string; topic: string; channel: Channel; audience?: string; tone?: string }>(
    "generate-content",
    async (task) => {
      const { businessId, topic, channel, audience, tone } = task.payload;
      const r = await providers.aiWriter.write({ topic, channel: channel ?? "wordpress", audience, tone });
      if (r.ok && r.data) {
        await db.addDraft(businessId, {
          title: r.data.title,
          body: r.data.body,
          channel: r.data.channel,
          tags: [],
          source: "ai-writer",
        });
      }
      await memory.add("action", `Generated content: ${topic}`, { channel, businessId });
      if (!r.ok) throw new Error(r.error ?? "generation failed");
      return r.data;
    },
  );

  // ── Reviews ─────────────────────────────────────────────────
  queue.register<{ businessId: string }>("sync-reviews", async (task) => {
    const { businessId } = task.payload;
    const r = await providers.reviews.fetchReviews();
    const list = Array.isArray(r.data) ? (r.data as Array<{ author: string; rating: number; text: string }>) : [];
    for (const rev of list) {
      await db.addReview(businessId, {
        author: rev.author,
        rating: rev.rating,
        text: rev.text,
        platform: "google",
        respondedAt: null,
      });
    }
    await db.logEvent(businessId, "reviews.synced", { count: list.length, mode: r.mode });
    return { synced: list.length };
  });

  queue.register<{ businessId: string; reviewId: string; text: string }>("respond-review", async (task) => {
    const { businessId, reviewId, text } = task.payload;
    const r = await providers.reviews.reply({ reviewId, text });
    if (r.ok) await db.markReviewResponded(businessId, reviewId);
    if (!r.ok) throw new Error(r.error ?? "reply failed");
    return r.data;
  });

  // ── Operations ──────────────────────────────────────────────
  queue.register<{ businessId: string; to: string; body: string }>("send-sms", async (task) => {
    const { businessId, to, body } = task.payload;
    const r = await providers.twilio.sendSms({ to, body });
    await db.logEvent(businessId, "sms.sent", { to, ok: r.ok });
    if (!r.ok) throw new Error(r.error ?? "sms failed");
    return r.data;
  });

  queue.register<{ businessId: string; to: string; subject: string; html: string }>(
    "send-email",
    async (task) => {
      const { businessId, to, subject, html } = task.payload;
      const r = await providers.sendgrid.sendEmail({ to, subject, html });
      await db.logEvent(businessId, "email.sent", { to, ok: r.ok });
      if (!r.ok) throw new Error(r.error ?? "email failed");
      return r.data;
    },
  );

  // ── Ads ─────────────────────────────────────────────────────
  queue.register<{
    businessId: string;
    name: string;
    objective: string;
    dailyBudget: number;
    platform: "meta-ads" | "google-ads";
  }>("launch-ad", async (task) => {
    const p = task.payload;
    const provider = p.platform === "google-ads" ? providers.googleAds : providers.metaAds;
    const r = await provider.createCampaign({
      name: p.name,
      objective: p.objective,
      dailyBudget: p.dailyBudget,
    });
    if (r.ok) {
      await db.addCampaign(p.businessId, {
        name: p.name,
        platform: p.platform,
        objective: p.objective,
        dailyBudget: p.dailyBudget,
        status: "paused",
      });
    }
    if (!r.ok) throw new Error(r.error ?? "campaign launch failed");
    return r.data;
  });

  // ── Reporting ───────────────────────────────────────────────
  queue.register<{ businessId: string }>("generate-report", async (task) => {
    return generateOwnerReport(task.payload.businessId);
  });

  // ── Webhook passthrough (routed by the webhook router) ──────
  queue.register<{ businessId: string; source: string; body: Record<string, unknown> }>(
    "webhook",
    async (task) => {
      const { businessId, source, body } = task.payload;
      await memory.add("context", `Webhook from ${source}`, { ...body, businessId });
      return { handled: true };
    },
  );
```

- [ ] **Step 8: Give the webhook router a business**

Webhook deliveries arrive with no `x-business` header, so `server/src/core/webhooks/router.ts` must resolve one before enqueueing. Add near the top:

```typescript
import { config } from "../../config.js";
import { db } from "../../data/db.js";
```

And inside the dispatch function, before building the task payload:

```typescript
  // Vendors cannot send our business header, so webhooks resolve to the
  // configured default. Plan 3 replaces this with a lookup from the vendor's
  // account id to the business that connected it.
  const business = await db.businesses.getBySlug(config.defaultBusinessSlug);
  if (!business) {
    log.error("default business missing; dropping webhook", { source });
    return { ok: false, error: "default business not configured" };
  }
  const payload = { ...normalised, businessId: business.id };
```

- [ ] **Step 9: Update the CRM provider**

In `server/src/providers/operations/crm.ts`, every method that touches `db` takes `businessId` as its first parameter and forwards it. The provider is a thin wrapper, so the change is mechanical — for example:

```typescript
  async addContact(businessId: string, input: ContactInput) {
    return this.call<Contact>(
      "addContact",
      async () => {
        const contact = await db.upsertContact(businessId, input);
        return { data: contact, externalId: contact.id };
      },
      () => {
        throw new Error("crm is always configured; mock path unreachable");
      },
    );
  }
```

Note that `CrmProvider.configured` returns `true` unconditionally, so its mock branch is dead code — keep the existing throw rather than inventing mock data.

- [ ] **Step 10: Update analytics and reports**

In `server/src/data/analytics.ts` and `server/src/data/reports.ts`, the exported functions take `businessId: string` as their first parameter and forward it to every `db.*` call:

```typescript
export async function computeAnalytics(businessId: string): Promise<Analytics> {
  const [contacts, reviews, campaigns, events] = await Promise.all([
    db.listContacts(businessId),
    db.listReviews(businessId),
    db.listCampaigns(businessId),
    db.listEvents(businessId, 500),
  ]);
  // ... existing aggregation logic unchanged
}
```

```typescript
export async function generateOwnerReport(businessId: string): Promise<OwnerReport> {
  const analytics = await computeAnalytics(businessId);
  // ... existing report logic unchanged
}
```

Keep the existing aggregation and formatting bodies exactly as they are — only the data-fetching calls gain the argument.

- [ ] **Step 11: Run the full suite**

Run: `cd server && npm run typecheck && npm test`
Expected: typecheck clean, all tests PASS including the pre-existing `system.test.ts` and `security.test.ts`

If `system.test.ts` fails, it is asserting against unscoped routes — update its expectations to seed a business and pass `x-business`, rather than weakening the scoping.

- [ ] **Step 12: Commit**

```bash
git add server/src/api/ server/src/core/orchestrator.ts server/src/core/webhooks/router.ts \
        server/src/providers/operations/crm.ts server/src/data/analytics.ts \
        server/src/data/reports.ts server/src/tests/api/business.test.ts
git commit -m "feat(api): resolve business per request and scope all reads and tasks"
```

---

### Task 7: Remove lowdb

**Files:**
- Modify: `server/package.json`
- Delete: `server/data.json`
- Modify: `README.md`
- Modify: `.env.example`

**Interfaces:**
- Consumes: everything above
- Produces: nothing new — this task only removes the superseded path

- [ ] **Step 1: Confirm nothing imports lowdb**

Run: `cd server && grep -rn "lowdb" src/ || echo "CLEAN"`
Expected: `CLEAN`. If anything prints, fix that file before continuing.

- [ ] **Step 2: Remove the dependency and the data file**

```bash
cd server
npm uninstall lowdb
rm -f data.json
```

- [ ] **Step 3: Update the README**

In `README.md`, replace the claim that the system boots with zero setup. Postgres is now required, and — per the uncommitted `assertSecurityConfig()` — so are `API_KEY`, `WEBHOOK_SECRET`, and `CORS_ORIGINS`. Add a Quick Start that reads:

```markdown
## Quick start

1. Start Postgres:
   `docker run --name marketing-pg -e POSTGRES_PASSWORD=devpass -e POSTGRES_USER=marketing -e POSTGRES_DB=marketing -p 5432:5432 -d postgres:16`
2. Copy `.env.example` to `.env` and fill in `DATABASE_URL`, `API_KEY`, `WEBHOOK_SECRET`, and `CORS_ORIGINS`.
   `API_KEY` and `WEBHOOK_SECRET` must each be at least 32 characters and must differ from each other.
3. `cd server && npm install && npm run migrate && npm run dev`

Provider credentials remain optional — any provider without credentials runs in
mock mode. The database and the security variables are the only hard requirements.
```

- [ ] **Step 4: Run the full suite one final time**

Run: `cd server && npm run typecheck && npm test`
Expected: typecheck clean, all tests PASS

- [ ] **Step 5: Verify a real boot**

Run: `cd server && npm run dev`
Expected: logs show `migration applied` (first run only), `default business created`, and the server listening on 4000.

Then, in a second terminal:

```bash
curl -s -H "x-api-key: $API_KEY" http://localhost:4000/api/businesses
```

Expected: JSON containing one business with slug `structure-webworks`.

- [ ] **Step 6: Commit**

```bash
git add server/package.json server/package-lock.json README.md .env.example
git rm --cached server/data.json 2>/dev/null || true
git commit -m "chore(data): remove lowdb now that postgres is the only backend"
```

---

## What this plan deliberately does not do

- **No OAuth, no token storage.** Providers still read credentials from the global `config` singleton, so live mode remains one account per platform per deployment. Creating a second business gives it its own CRM data but not its own social accounts. That is Plans 2 and 3.
- **No provider refactor.** `BaseProvider.configured` still reads global env.
- **No authentication or authorization.** `resolveBusiness` trusts the caller, because the existing API-key middleware already gated the route. Per your single-operator decision, that is correct for now — but it means the `x-business` header is a convenience, not a security boundary, and the 404 is not an access control. Adding users later means adding a real check inside this middleware.
- **No dashboard changes.** The dashboard will keep hitting the default business until Plan 4 adds a switcher.
- **`memory/vectorStore.ts` is not scoped.** Context memory remains global across businesses. It stores generated text and action summaries, so cross-tenant bleed is a real concern — worth its own task in Plan 2.

## Known issues this plan will surface but not fix

- `server/package.json` has a `worker` script pointing at `src/core/queue/worker.ts`, which does not exist. Unrelated to this work; noted so it is not mistaken for breakage introduced here.
- `assertSecurityConfig()` (uncommitted) makes the server refuse to boot without security env vars, contradicting the current README. Task 7 Step 3 fixes the README.
