// src/domain/booking.ts
import { randomUUID } from "node:crypto";
import { db, sql } from "../db/client";
import { sqlState } from "../db/errors";
import { initialiseTransaction } from "../payments/paystack";
import { quote, type SeasonalRate } from "./quote";

export class DatesTakenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DatesTakenError";
  }
}
export class PropertyNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PropertyNotFoundError";
  }
}
export class GuestDetailsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GuestDetailsError";
  }
}
export class BookingNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BookingNotFoundError";
  }
}
export class BookingNotHeldError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BookingNotHeldError";
  }
}
export class PaymentAlreadyExistsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PaymentAlreadyExistsError";
  }
}

export type HoldInput = {
  propertyId: string;
  checkIn: string;
  checkOut: string;
  guests: number;
  guest: { name: string; email: string; phone: string };
};

type PropertyRow = {
  base_rate_cents: number;
  cleaning_fee_cents: number;
  min_nights: number;
  max_guests: number;
};

type RateRow = {
  starts_on: string | Date;
  ends_on: string | Date;
  rate_cents: number;
  min_nights: number | null;
};

const DEFAULT_HOLD_MINUTES = 15;

function readHoldMinutes(raw: string | undefined): number {
  if (raw === undefined) return DEFAULT_HOLD_MINUTES;
  const minutes = Number(raw);
  if (!/^\d+$/.test(raw.trim()) || !Number.isSafeInteger(minutes) || minutes < 1) {
    throw new Error(`HOLD_MINUTES must be a positive whole number of minutes, got "${raw}"`);
  }
  return minutes;
}

// Evaluated at import so a misconfigured environment fails at startup.
const HOLD_MINUTES = readHoldMinutes(process.env.HOLD_MINUTES);

/**
 * Just enough that the booking is reachable: text, an @, text. Not RFC
 * validation, and deliberately not trying to be.
 */
function requireReachableGuest(guest: HoldInput["guest"]): void {
  if (typeof guest?.name !== "string" || guest.name.trim() === "") {
    throw new GuestDetailsError("a booking needs the guest's name");
  }
  const email = typeof guest.email === "string" ? guest.email.trim() : "";
  const at = email.indexOf("@");
  if (at < 1 || at === email.length - 1) {
    throw new GuestDetailsError("a booking needs an email address we can reach the guest on");
  }
  if (typeof guest.phone !== "string" || guest.phone.trim() === "") {
    throw new GuestDetailsError("a booking needs the guest's phone number");
  }
}

export async function createHold(input: HoldInput) {
  requireReachableGuest(input.guest);

  const rows = await db.execute(sql`
    SELECT base_rate_cents, cleaning_fee_cents, min_nights, max_guests
    FROM properties WHERE id = ${input.propertyId} AND active = true`);
  const p = (rows as unknown as PropertyRow[])[0];
  if (!p) throw new PropertyNotFoundError(`no such property: ${input.propertyId}`);

  const seasonRows = await db.execute(sql`
    SELECT starts_on, ends_on, rate_cents, min_nights
    FROM property_rates WHERE property_id = ${input.propertyId}`);
  const rates: SeasonalRate[] = (seasonRows as unknown as RateRow[]).map((r) => ({
    startsOn: String(r.starts_on).slice(0, 10),
    endsOn: String(r.ends_on).slice(0, 10),
    rateCents: r.rate_cents,
    minNights: r.min_nights ?? undefined,
  }));

  const q = quote(
    {
      baseRateCents: p.base_rate_cents,
      cleaningFeeCents: p.cleaning_fee_cents,
      minNights: p.min_nights,
      maxGuests: p.max_guests,
    },
    rates, input.checkIn, input.checkOut, input.guests,
  );

  const bookingId = randomUUID();
  const heldUntil = new Date(Date.now() + HOLD_MINUTES * 60 * 1000);

  try {
    // One transaction, so a lapsed hold is never cleared for a booking that
    // then fails to insert.
    await db.transaction(async (tx) => {
      // The no_overlap exclusion constraint cannot carry a now() term, so a hold
      // whose held_until has passed still occupies it until something clears the
      // row. Search already shows such dates as free, so createHold must not
      // refuse them: clear this property's lapsed holds first, with the same
      // condition the sweeper uses. A live hold, or a concurrent insert, is
      // untouched here and still lands on the 23P01 catch below.
      await tx.execute(sql`
        UPDATE bookings SET status = 'expired', held_until = NULL
         WHERE property_id = ${input.propertyId} AND status = 'held' AND held_until < now()`);

      await tx.execute(sql`
        INSERT INTO bookings (id, property_id, guest_name, guest_email, guest_phone,
                              check_in, check_out, guests, nightly_cents, fees_cents,
                              total_cents, status, held_until)
        VALUES (${bookingId}, ${input.propertyId}, ${input.guest.name},
                ${input.guest.email}, ${input.guest.phone},
                ${input.checkIn}::date, ${input.checkOut}::date, ${input.guests},
                ${q.nightlyCents}, ${q.feesCents}, ${q.totalCents}, 'held', ${heldUntil.toISOString()}::timestamptz)`);
    });
  } catch (err) {
    // 23P01 is Postgres' exclusion_violation: the constraint did its job and
    // somebody else got these dates first. This is the race we cannot lose.
    // Drizzle wraps driver errors in DrizzleQueryError; the SQLSTATE is on .cause.
    if (sqlState(err) === "23P01") {
      throw new DatesTakenError("those dates were just taken");
    }
    throw err;
  }

  return { bookingId, totalCents: q.totalCents, heldUntil };
}

type PayableBookingRow = {
  total_cents: number;
  status: string;
  guest_email: string;
  seconds_left: number | null;
};

/**
 * A guest needs a couple of minutes to enter a card. Starting a checkout
 * against a hold with less than this left sets them up to pay for nothing: the
 * sweeper expires the hold mid-payment and the charge lands on a booking that
 * can no longer be confirmed.
 */
const MIN_HOLD_LEFT_SECONDS = 2 * 60;

/** Short and recognisable in Paystack's dashboard; the UUID makes it unique. */
const REFERENCE_PREFIX = "xbnb_";

/**
 * Starts the money path: records a pending payment for a held booking and asks
 * Paystack for a checkout URL. `handleWebhook` is the exit.
 *
 * There is deliberately no amount parameter. The amount is the booking's own
 * `total_cents`, read from the database inside this function, so the payment
 * record cannot be given a number by a caller.
 *
 * The row is inserted (and committed) before Paystack is called. If Paystack
 * fails, the error propagates and a `pending` payment is left behind, which
 * reconciliation settles; the reverse order could leave a charge with no
 * local record. `deps.initialise` is injected so tests do not call Paystack.
 */
export async function createPayment(
  bookingId: string,
  deps: { initialise?: typeof initialiseTransaction } = {},
): Promise<{ reference: string; authorizationUrl: string; amountCents: number }> {
  const initialise = deps.initialise ?? initialiseTransaction;
  const reference = `${REFERENCE_PREFIX}${randomUUID()}`;

  // The booking row is locked for the check-and-insert so two concurrent calls
  // cannot both see "no payment yet" and each insert one.
  const { amountCents, email } = await db.transaction(async (tx) => {
    const rows = (await tx.execute(sql`
      SELECT total_cents, status, guest_email,
             EXTRACT(EPOCH FROM (held_until - now()))::float8 AS seconds_left FROM bookings
       WHERE id = ${bookingId} FOR UPDATE`)) as unknown as PayableBookingRow[];
    const booking = rows[0];
    if (!booking) throw new BookingNotFoundError(`no such booking: ${bookingId}`);
    if (booking.status !== "held") {
      throw new BookingNotHeldError(`booking ${bookingId} is ${booking.status}, not held; it cannot take a payment`);
    }

    // Measured on the database clock, which is the one the sweeper uses. A hold
    // that has lapsed stays 'held' until the sweeper runs, so status alone is not enough.
    if (booking.seconds_left === null || booking.seconds_left < MIN_HOLD_LEFT_SECONDS) {
      throw new BookingNotHeldError(
        `booking ${bookingId} has less than ${MIN_HOLD_LEFT_SECONDS / 60} minutes of hold left; start a new booking`,
      );
    }

    const existing = (await tx.execute(sql`
      SELECT id FROM payments WHERE booking_id = ${bookingId} LIMIT 1`)) as unknown as { id: string }[];
    if (existing.length > 0) {
      throw new PaymentAlreadyExistsError(`booking ${bookingId} already has a payment`);
    }

    await tx.execute(sql`
      INSERT INTO payments (id, booking_id, reference, amount_cents, status)
      VALUES (${randomUUID()}, ${bookingId}, ${reference}, ${booking.total_cents}, 'pending')`);
    return { amountCents: booking.total_cents, email: booking.guest_email };
  });

  const { authorizationUrl } = await initialise({ reference, amountCents, email });
  return { reference, authorizationUrl, amountCents };
}
