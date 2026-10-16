// src/domain/booking.ts
import { randomUUID } from "node:crypto";
import { db, sql } from "../db/client";
import { quote, type SeasonalRate } from "./quote";

export class DatesTakenError extends Error {}
export class PropertyNotFoundError extends Error {}
export class GuestDetailsError extends Error {}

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

function sqlState(err: unknown): string | undefined {
  const e = err as { code?: string; cause?: { code?: string } };
  return e?.cause?.code ?? e?.code;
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
    await db.execute(sql`
      INSERT INTO bookings (id, property_id, guest_name, guest_email, guest_phone,
                            check_in, check_out, guests, nightly_cents, fees_cents,
                            total_cents, status, held_until)
      VALUES (${bookingId}, ${input.propertyId}, ${input.guest.name},
              ${input.guest.email}, ${input.guest.phone},
              ${input.checkIn}::date, ${input.checkOut}::date, ${input.guests},
              ${q.nightlyCents}, ${q.feesCents}, ${q.totalCents}, 'held', ${heldUntil.toISOString()}::timestamptz)`);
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
