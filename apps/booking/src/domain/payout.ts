const DEFAULT_PAYOUT_WINDOW_DAYS = 2;

function readPayoutWindowDays(raw: string | undefined): number {
  if (raw === undefined) return DEFAULT_PAYOUT_WINDOW_DAYS;
  const days = Number(raw);
  if (!/^\d+$/.test(raw.trim()) || !Number.isSafeInteger(days) || days < 1 || days > 365) {
    throw new Error(`PAYOUT_WINDOW_DAYS must be a whole number of days from 1 to 365 (0 would make a host payable the day the guest arrives), got "${raw}"`);
  }
  return days;
}

// Evaluated at import so a misconfigured environment fails at startup.
/**
 * How many days after check-in a host becomes payable: `due_after` is
 * check-in plus this window, which leaves room for a no-show or a mid-stay
 * dispute to surface before the money leaves by EFT. Default of 2 days from
 * the spec's "check-in plus the agreed window", pending the owner's
 * confirmation before launch.
 */
export const PAYOUT_WINDOW_DAYS = readPayoutWindowDays(process.env.PAYOUT_WINDOW_DAYS);
