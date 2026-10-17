// src/domain/quote.ts
import { eachNight, nights, validateStay } from "./dates";

export class QuoteError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "QuoteError";
  }
}

export type QuoteProperty = {
  baseRateCents: number;
  cleaningFeeCents: number;
  minNights: number;
  maxGuests: number;
};

export type SeasonalRate = {
  startsOn: string;
  endsOn: string;      // exclusive, like every other range here
  rateCents: number;
  minNights?: number;
};

export type Quote = {
  nights: number;
  nightlyCents: number;
  feesCents: number;
  totalCents: number;
  lines: { label: string; cents: number }[];
};

/**
 * Overlapping seasonal rates are resolved by array order: the first rate that
 * covers the night wins. Callers must pass rates in the order they want applied.
 */
function rateFor(night: string, rates: SeasonalRate[]): SeasonalRate | null {
  return rates.find((r) => night >= r.startsOn && night < r.endsOn) ?? null;
}

export function quote(
  property: QuoteProperty,
  rates: SeasonalRate[],
  checkIn: string,
  checkOut: string,
  guests: number,
): Quote {
  validateStay(checkIn, checkOut);

  if (!Number.isInteger(guests) || guests < 1) {
    throw new QuoteError("a stay needs at least one guest, counted in whole people");
  }

  if (guests > property.maxGuests) {
    throw new QuoteError(`this place takes up to ${property.maxGuests} guests`);
  }

  const list = eachNight(checkIn, checkOut);
  const n = nights(checkIn, checkOut);

  // A seasonal minimum applies if any night of the stay falls inside it.
  const minimum = list.reduce((min, night) => {
    const season = rateFor(night, rates);
    return Math.max(min, season?.minNights ?? 0);
  }, property.minNights);

  if (n < minimum) {
    throw new QuoteError(`these dates need at least ${minimum} nights`);
  }

  const nightlyCents = list.reduce((sum, night) => {
    const season = rateFor(night, rates);
    return sum + (season?.rateCents ?? property.baseRateCents);
  }, 0);

  const feesCents = property.cleaningFeeCents;

  return {
    nights: n,
    nightlyCents,
    feesCents,
    totalCents: nightlyCents + feesCents,
    lines: [
      { label: `${n} night${n === 1 ? "" : "s"}`, cents: nightlyCents },
      ...(feesCents > 0 ? [{ label: "Cleaning fee", cents: feesCents }] : []),
    ],
  };
}

/**
 * For a caller that does not exist yet: a future HTTP layer should run this
 * before it even quotes, so a client that sends its own idea of the price is
 * turned away early with a message a person can act on.
 *
 * Nothing in the engine calls it, and it is not what protects the money. The
 * real enforcement is in `confirmPaidBooking`, which refuses to confirm a
 * payment whose amount differs from the booking's own `total_cents`, and in
 * `createPayment`, which takes the amount from the database and never from
 * an argument.
 */
export function assertAmountMatches(q: Quote, claimedCents: number): void {
  if (claimedCents !== q.totalCents) {
    throw new QuoteError(
      `the amount does not match: this stay costs ${q.totalCents} cents`,
    );
  }
}
