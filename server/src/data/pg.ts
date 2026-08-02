/**
 * Postgres connection pool and query helpers.
 *
 * The whole data layer goes through `query` / `queryOne` / `withTransaction`.
 * Values are always passed as parameters and never interpolated into SQL, so
 * injection is structurally impossible here rather than merely avoided.
 *
 * The pool is created lazily. The plan called for a module-load throw when
 * DATABASE_URL is absent, but that makes an unrelated import of any file in the
 * data layer crash with a stack trace pointing at the wrong place. Deferring to
 * first use fails just as loudly, at the moment the database is actually
 * needed, with a message that says what to do about it.
 */
import pg from "pg";
import { createLogger } from "../logger.js";

const log = createLogger("data:pg");

/** Anything that can run a parameterised query: the pool, or a transaction client. */
export interface Querier {
  query<T>(sql: string, params?: unknown[]): Promise<T[]>;
}

const MISSING_URL =
  "DATABASE_URL is required. Start a local Postgres with the docker command in " +
  "README.md, then set DATABASE_URL in .env.";

let pool: pg.Pool | null = null;

/** The shared pool, created on first use. */
export function getPool(): pg.Pool {
  if (pool) return pool;

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error(MISSING_URL);

  pool = new pg.Pool({ connectionString, max: 10, idleTimeoutMillis: 30_000 });

  // An idle client erroring is not fatal — the pool replaces it — but silence
  // here would hide a database that is quietly cycling connections.
  pool.on("error", (err: Error) => {
    log.error("idle client error", { error: err.message });
  });

  return pool;
}

export async function query<T>(sql: string, params: unknown[] = []): Promise<T[]> {
  const res = await getPool().query(sql, params);
  return res.rows as T[];
}

export async function queryOne<T>(sql: string, params: unknown[] = []): Promise<T | null> {
  const rows = await query<T>(sql, params);
  return rows[0] ?? null;
}

/** Run `fn` inside a transaction, rolling back on any throw. */
export async function withTransaction<T>(fn: (q: Querier) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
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
    // A failed ROLLBACK must not mask the original error — that is the one
    // worth reporting.
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      log.error("rollback failed", {
        error: rollbackErr instanceof Error ? rollbackErr.message : "unknown",
      });
    }
    throw err;
  } finally {
    client.release();
  }
}

export async function closePool(): Promise<void> {
  if (!pool) return;
  const closing = pool;
  pool = null;
  await closing.end();
}
