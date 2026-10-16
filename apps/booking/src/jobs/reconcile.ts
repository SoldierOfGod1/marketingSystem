import { db, sql } from "../db/client";
import { confirmPaidBooking } from "../payments/confirm";
import { fetchTransaction, PaystackConfigError } from "../payments/paystack";

/**
 * How old a booking must be before we ask Paystack about it. This MUST stay
 * below the hold duration (15 minutes): the expiry sweeper moves a hold to
 * `expired` at that point, and a cutoff above it would mean this job could
 * never see a live hold. Expired bookings are also searched, because that is
 * where a late payment for a swept hold ends up.
 */
const STALE_AFTER_MINUTES = 10;

type StaleRow = {
  payment_id: string;
  reference: string;
  amount_cents: number;
  booking_id: string;
  check_in: Date | string;
  host_id: string;
};

/**
 * Every booking system eventually takes money and shows a failure, because a
 * webhook did not arrive. This job is the answer: for any booking still
 * awaiting payment past the cutoff, ask Paystack directly whether the money
 * landed. Returns the number of bookings confirmed.
 *
 * `deps.fetch` is injected so tests do not call Paystack.
 */
export async function reconcileStaleHolds(
  deps: { fetch?: typeof fetchTransaction } = {},
  now: Date = new Date(),
): Promise<number> {
  const ask = deps.fetch ?? fetchTransaction;
  const cutoff = new Date(now.getTime() - STALE_AFTER_MINUTES * 60 * 1000);

  const rows = (await db.execute(sql`
    SELECT p.id AS payment_id, p.reference, p.amount_cents, p.booking_id,
           b.check_in, pr.host_id
      FROM payments p
      JOIN bookings b ON b.id = p.booking_id
      JOIN properties pr ON pr.id = b.property_id
     WHERE b.status IN ('held', 'expired') AND p.status = 'pending'
       AND b.created_at < ${cutoff.toISOString()}::timestamptz
     ORDER BY b.created_at, p.id`)) as unknown as StaleRow[];

  let confirmed = 0;
  let failed = 0;
  for (const row of rows) {
    let tx;
    try {
      tx = await ask(row.reference);
    } catch (err) {
      // A missing key is a misconfigured deployment: fail loudly rather than
      // return 0 for ever. Anything else is transport or HTTP, and one
      // unreachable lookup must not lose the other bookings' work; this
      // booking stays pending and the next run asks again.
      if (err instanceof PaystackConfigError) throw err;
      console.error(
        `reconcile: lookup failed for ${row.reference}: ${err instanceof Error ? err.message : String(err)}`,
      );
      continue;
    }
    if (!tx || tx.status !== "success") continue;
    if (tx.amountCents !== row.amount_cents) {
      // Never confirm a mismatch. Paystack says paid but for a different sum:
      // a stronger signal of trouble than a failed lookup, so it is logged.
      console.error(
        `reconcile: amount mismatch for ${row.reference}: paystack ${tx.amountCents}, expected ${row.amount_cents}`,
      );
      continue;
    }

    // One transaction per booking: a crash cannot leave a paid payment with no
    // payout, and one booking's failure cannot roll back the others. A failing
    // booking is logged and skipped so it cannot block the ones behind it.
    let result;
    try {
      result = await db.transaction((trx) =>
        confirmPaidBooking(trx, {
          paymentId: row.payment_id,
          bookingId: row.booking_id,
          hostId: row.host_id,
          amountCents: row.amount_cents,
          checkIn: row.check_in,
        }),
      );
    } catch (err) {
      if (err instanceof PaystackConfigError) throw err;
      failed += 1;
      console.error(
        `reconcile: confirming ${row.reference} failed: ${err instanceof Error ? err.message : String(err)}`,
      );
      continue;
    }
    if (result.outcome === "confirmed") confirmed += 1;
    if (result.outcome === "amount-mismatch") {
      // Paystack and the payment row agree, but the payment row disagrees with
      // the booking it belongs to. Nothing was written. This is a failure, not
      // a confirmation, and the run must say so.
      failed += 1;
      console.error(
        `reconcile: ${row.reference} amount ${row.amount_cents} does not match the total of booking ${row.booking_id}; nothing written`,
      );
    }
    if (result.outcome === "booking-not-held") {
      // Not a confirmation, but not a no-op either: the payment is now
      // recorded as paid against a booking nobody will confirm. A human needs
      // to see it (refund or manual review). The state `payment paid, booking
      // not confirmed, no payout` is also what a later operator tool reads.
      console.error(
        `reconcile: ${row.reference} paid but booking ${row.booking_id} is no longer held; needs refund or manual review`,
      );
    }
  }
  if (failed > 0) {
    // A run with failures must not look successful to whatever schedules it.
    // Everything already confirmed stays confirmed: each booking committed alone.
    throw new Error(`reconcile: ${confirmed} confirmed, ${failed} failed`);
  }
  return confirmed;
}
