/**
 * Test database harness.
 *
 * Runs migrations once, then truncates all tenant tables before each test.
 * The guard below is load-bearing: without it, a mis-set DATABASE_URL would
 * silently truncate the development database instead of the test one.
 */
import { query } from "../../data/pg.js";
import { runMigrations } from "../../data/migrate.js";

let migrated = false;

export async function resetTestDb(): Promise<void> {
  const url = process.env.DATABASE_URL ?? "";
  if (!url.includes("test")) {
    throw new Error(
      `Refusing to truncate: DATABASE_URL does not look like a test database (${url}). ` +
        "Tests must run with DATABASE_URL set from DATABASE_URL_TEST — see vitest.config.ts.",
    );
  }

  if (!migrated) {
    await runMigrations();
    migrated = true;
  }

  // CASCADE clears every child table via its FK. Ids are application-generated,
  // so RESTART IDENTITY is a no-op here but harmless and future-proof.
  await query("TRUNCATE businesses RESTART IDENTITY CASCADE");
}
