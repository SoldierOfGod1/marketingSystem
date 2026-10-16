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
  // Date.parse rolls impossible days over (2026-02-30 -> 2026-03-02), so a
  // value is only real if it survives a round trip back to the same string.
  if (Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== iso) {
    throw new StayError(`not a real date: "${iso}"`);
  }
  return ms;
}

/**
 * No real guest books three years in one reservation, and without a ceiling a
 * public endpoint can ask eachNight() for millions of strings. 365 is past any
 * genuine stay and still cheap to enumerate.
 */
export const MAX_NIGHTS = 365;

const DAY_MS = 86_400_000;

export function nights(checkIn: string, checkOut: string): number {
  return Math.round((parse(checkOut) - parse(checkIn)) / DAY_MS);
}

export function validateStay(checkIn: string, checkOut: string): void {
  const n = nights(checkIn, checkOut);
  if (n < 1) throw new StayError("a stay must be at least one night");
  if (n > MAX_NIGHTS) {
    throw new StayError(`a stay cannot exceed ${MAX_NIGHTS} nights, got ${n}`);
  }
}

export function eachNight(checkIn: string, checkOut: string): string[] {
  validateStay(checkIn, checkOut);
  const out: string[] = [];
  for (let t = parse(checkIn); t < parse(checkOut); t += DAY_MS) {
    out.push(new Date(t).toISOString().slice(0, 10));
  }
  return out;
}
