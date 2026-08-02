import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { runMigrations } from "../../data/migrate.js";
import { query, closePool } from "../../data/pg.js";

describe("migrations", () => {
  // Other test files call runMigrations() via the testDb helper, and the
  // database persists across files. Start from a genuinely empty schema so
  // "applies the pending migration" is testable regardless of file order.
  beforeAll(async () => {
    const url = process.env.DATABASE_URL ?? "";
    if (!url.includes("test")) {
      throw new Error(`Refusing to drop schema: DATABASE_URL is not a test database (${url})`);
    }
    await query("DROP SCHEMA public CASCADE");
    await query("CREATE SCHEMA public");
  });

  afterAll(async () => {
    // Leave a migrated schema behind so a later file that assumes tables exist
    // is not affected by the drop above.
    await runMigrations();
    await closePool();
  });

  it("creates the tenant tables and is idempotent", async () => {
    const first = await runMigrations();
    expect(first).toContain("001_init.sql");

    // Re-running must be a no-op, not a duplicate-table error.
    const second = await runMigrations();
    expect(second).toEqual([]);

    const rows = await query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = 'public' ORDER BY table_name`,
    );
    const names = rows.map((r) => r.table_name);

    expect(names).toContain("businesses");
    expect(names).toContain("contacts");
    expect(names).toContain("reviews");
    expect(names).toContain("drafts");
    expect(names).toContain("campaigns");
    expect(names).toContain("events");
    expect(names).toContain("schema_migrations");
  });

  it("scopes every tenant table with a cascading business_id", async () => {
    await runMigrations();

    const rows = await query<{ table_name: string }>(
      `SELECT c.table_name
         FROM information_schema.columns c
        WHERE c.table_schema = 'public'
          AND c.column_name = 'business_id'
          AND c.is_nullable = 'NO'
        ORDER BY c.table_name`,
    );
    const scoped = rows.map((r) => r.table_name);

    for (const table of ["campaigns", "contacts", "drafts", "events", "reviews"]) {
      expect(scoped).toContain(table);
    }

    // Deleting a business must not strand orphan rows behind it.
    const fks = await query<{ delete_rule: string }>(
      `SELECT rc.delete_rule
         FROM information_schema.referential_constraints rc
         JOIN information_schema.key_column_usage k
           ON k.constraint_name = rc.constraint_name
        WHERE k.column_name = 'business_id'`,
    );
    expect(fks.length).toBeGreaterThanOrEqual(5);
    for (const fk of fks) expect(fk.delete_rule).toBe("CASCADE");
  });
});
