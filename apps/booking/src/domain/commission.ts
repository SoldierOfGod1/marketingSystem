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
 * 12% of the gross, taken from the host. Default from the spec, pending the
 * owner's confirmation. The remainder is the host's, and the two always add
 * back to the gross.
 */
export function commissionFor(grossCents: number): { commissionCents: number; netCents: number } {
  const { part, rest } = splitPercent(grossCents, PERCENT);
  return { commissionCents: part, netCents: rest };
}
