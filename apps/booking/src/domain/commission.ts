import { splitPercent } from "./money";

const DEFAULT_COMMISSION_PERCENT = 12;

function readCommissionPercent(raw: string | undefined): number {
  if (raw === undefined) return DEFAULT_COMMISSION_PERCENT;
  const percent = Number(raw);
  if (raw.trim() === "" || !Number.isFinite(percent) || percent < 0 || percent > 100) {
    throw new Error(`COMMISSION_PERCENT must be a number from 0 to 100, got "${raw}"`);
  }
  return percent;
}

// Evaluated at import so a misconfigured environment fails at startup.
const PERCENT = readCommissionPercent(process.env.COMMISSION_PERCENT);

/**
 * 12% of the gross, taken from the host. Confirmed by the owner on 2026-10-17,
 * against a market that clusters at 15%: LekkeSlaap takes 15% excluding VAT
 * (about 17.25% once VAT is added) plus R600 to activate a property, Airbnb
 * about 15.5% host-only, Booking.com around 15%. ExpressBNB is not VAT
 * registered, so 12% is a true 12% and the host keeps the difference.
 *
 * Payment processing comes out of this 12%, not on top of it.
 *
 * The remainder is the host's, and the two always add back to the gross.
 */
export function commissionFor(grossCents: number): { commissionCents: number; netCents: number } {
  const { part, rest } = splitPercent(grossCents, PERCENT);
  return { commissionCents: part, netCents: rest };
}
