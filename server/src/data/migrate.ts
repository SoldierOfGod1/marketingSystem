/**
 * Migration runner.
 *
 * Applies every .sql file in server/migrations in filename order, each inside a
 * transaction, recording it in schema_migrations so reruns are no-ops.
 * Deliberately tiny — this codebase hand-rolls its logger, queue and provider
 * base, so an ORM's migration tool would be the odd one out.
 *
 * Path note: `../../migrations` resolves to server/migrations from both
 * src/data (tsx) and dist/data (compiled), so no build-time special-casing.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createLogger } from "../logger.js";
import { getPool, query, withTransaction } from "./pg.js";

const log = createLogger("data:migrate");

const MIGRATIONS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "migrations");

/**
 * Arbitrary constant, shared by every process running migrations. Two servers
 * booting at once would otherwise both see the same pending list and race to
 * apply it; the second would fail on a duplicate schema_migrations insert.
 *
 * The lock is session-scoped, so it must be taken and released on ONE dedicated
 * client — `query()` borrows an arbitrary client from the pool and returns it,
 * which would release the lock on a different connection than acquired it and
 * leak the original until the pool recycled it.
 */
const ADVISORY_LOCK_ID = 4_815_162_342;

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

  // Serialise concurrent runners on one dedicated client (see note above).
  const lockClient = await getPool().connect();
  await lockClient.query("SELECT pg_advisory_lock($1)", [ADVISORY_LOCK_ID]);

  try {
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
  } finally {
    try {
      await lockClient.query("SELECT pg_advisory_unlock($1)", [ADVISORY_LOCK_ID]);
    } finally {
      // Releasing the client back to the pool also ends its session, which
      // drops the lock even if the unlock statement itself failed.
      lockClient.release();
    }
  }
}
