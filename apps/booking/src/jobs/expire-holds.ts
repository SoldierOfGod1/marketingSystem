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
     WHERE status = 'held' AND held_until < ${now.toISOString()}::timestamptz`);
  return (result as unknown as { count?: number }).count ?? 0;
}
