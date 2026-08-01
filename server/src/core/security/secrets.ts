/**
 * Constant-time secret comparison.
 *
 * `crypto.timingSafeEqual` throws on length mismatch — and the lengths
 * themselves leak information — so both sides are hashed to a fixed 32 bytes
 * before comparison. This makes the comparison safe for secrets of any length.
 */
import { createHash, timingSafeEqual } from "node:crypto";

const digest = (value: string): Buffer => createHash("sha256").update(value, "utf8").digest();

/** True when `a` and `b` are identical, in time independent of where they differ. */
export function safeEqual(a: string | undefined | null, b: string | undefined | null): boolean {
  if (typeof a !== "string" || typeof b !== "string") return false;
  if (a.length === 0 || b.length === 0) return false;
  return timingSafeEqual(digest(a), digest(b));
}
