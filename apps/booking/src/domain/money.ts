/** Everything in this system is integer cents. A float here is a bug later. */
function assertCents(cents: number): void {
  if (!Number.isInteger(cents)) {
    throw new Error(`expected integer cents, got ${cents}`);
  }
}

export function rand(cents: number): string {
  assertCents(cents);
  const neg = cents < 0;
  const abs = Math.abs(cents);
  const whole = Math.floor(abs / 100);
  const part = String(abs % 100).padStart(2, "0");
  // South African convention: space as the thousands separator.
  const grouped = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  return `${neg ? "-" : ""}R${grouped}.${part}`;
}

export function toCents(amountInRand: number): number {
  return Math.round(amountInRand * 100);
}

/**
 * Split cents by a percentage. The remainder goes to `rest`, so the two parts
 * always add back to the original — a cent lost here is a payout that will not
 * reconcile six months from now.
 */
export function splitPercent(cents: number, percent: number): { part: number; rest: number } {
  assertCents(cents);
  const part = Math.round((cents * percent) / 100);
  return { part, rest: cents - part };
}
