// src/domain/dates.ts

export class StayError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StayError";
  }
}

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

/**
 * The civil date right now in South Africa, as YYYY-MM-DD. "Today" for a
 * booking is the guest's and host's calendar day, not the server's local day
 * and not UTC's: Johannesburg is UTC+2 all year (no daylight saving), so for
 * the first two hours of each local day UTC is still on the previous date.
 */
export function johannesburgToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Johannesburg",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/**
 * `today` defaults to the Johannesburg civil date; pass it explicitly to make
 * the check deterministic. A stay may start today (a same-day booking is
 * legitimate) but not before: otherwise a hold on past nights would produce a
 * payout that is due immediately for a stay that never happened.
 */
export function validateStay(checkIn: string, checkOut: string, today: string = johannesburgToday()): void {
  const n = nights(checkIn, checkOut);
  if (n < 1) throw new StayError("a stay must be at least one night");
  if (n > MAX_NIGHTS) {
    throw new StayError(`a stay cannot exceed ${MAX_NIGHTS} nights, got ${n}`);
  }
  if (parse(checkIn) < parse(today)) {
    throw new StayError(`check-in ${checkIn} is in the past; the earliest date you can book is ${today}`);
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
