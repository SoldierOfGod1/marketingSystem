import { db, sql } from "../db/client";
import { confirmPaidBooking } from "../payments/confirm";
import { fetchTransaction, PaystackConfigError } from "../payments/paystack";

/**
 * How old a booking must be before we ask Paystack about it: long enough that a
 * guest still completing checkout, and the webhook that follows it, has had time
 * to arrive. The value is independent of the hold duration (HOLD_MINUTES, which
 * is configurable): a booking the sweeper has already moved to `expired` is
 * searched too, because that is where a late payment for a swept hold ends up,
 * so it makes no difference to correctness which side of the hold duration this
 * falls on. A cutoff longer than the hold only delays when a lost webhook is
 * noticed.
 */
const STALE_AFTER_MINUTES = 10;

/**
 * How far back the routine sweep looks. An abandoned checkout leaves its
 * payment `pending` for ever, so without a ceiling every run would re-ask
 * Paystack about every checkout ever abandoned, and the job's runtime would
 * grow until runs overlapped. Anything older than this gets one final lookup
 * and is then settled (see `settlePayment`), which removes it from the set.
 */
const SWEEP_WINDOW_HOURS = 24;

type StaleRow = {
  payment_id: string;
  reference: string;
  amount_cents: number;
  booking_id: string;
  check_in: Date | string;
  host_id: string;
  past_window: boolean;
};

type PaystackLookup = typeof fetchTransaction;

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Every booking system eventually takes money and shows a failure, because a
 * webhook did not arrive. This job is the answer: for any booking still
 * awaiting payment past the cutoff, ask Paystack directly whether the money
 * landed. Returns the number of bookings confirmed.
 *
 * Bookings older than SWEEP_WINDOW_HOURS are asked about exactly once more:
 * if the money landed they are confirmed like any other; if it did not, the
 * payment is marked `failed` so the row never comes back.
 *
 * `deps.fetch` is injected so tests do not call Paystack.
 */
export async function reconcileStaleHolds(
  deps: { fetch?: PaystackLookup } = {},
  now: Date = new Date(),
): Promise<number> {
  const ask = deps.fetch ?? fetchTransaction;
  const cutoff = new Date(now.getTime() - STALE_AFTER_MINUTES * 60 * 1000);
  const windowStart = new Date(now.getTime() - SWEEP_WINDOW_HOURS * 60 * 60 * 1000);

  const rows = (await db.execute(sql`
    SELECT p.id AS payment_id, p.reference, p.amount_cents, p.booking_id,
           b.check_in, pr.host_id,
           (b.created_at < ${windowStart.toISOString()}::timestamptz) AS past_window
      FROM payments p
      JOIN bookings b ON b.id = p.booking_id
      JOIN properties pr ON pr.id = b.property_id
     WHERE b.status IN ('held', 'expired') AND p.status = 'pending'
       AND b.created_at < ${cutoff.toISOString()}::timestamptz
     ORDER BY b.created_at, p.id`)) as unknown as StaleRow[];

  let confirmed = 0;
  let failed = 0;
  let needsReview = 0;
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
      console.error(`reconcile: lookup failed for ${row.reference}: ${messageOf(err)}`);
      continue;
    }
    if (!tx || tx.status !== "success") {
      if (row.past_window) {
        const verdict = classifyUnpaid(tx?.status);
        if (verdict === "unrecognised") {
          console.error(
            `reconcile: ${row.reference} has an unrecognised Paystack status "${tx?.status}"; treating as dead`,
          );
        }
        if (verdict === "in-flight") {
          console.error(
            `reconcile: ${row.reference} is still "${tx?.status}" at Paystack after ${SWEEP_WINDOW_HOURS}h; left pending, not written off`,
          );
        } else {
          try {
            await settlePayment(row, "failed");
          } catch (err) {
            failed += 1;
            console.error(`reconcile: settling ${row.reference} failed: ${messageOf(err)}`);
          }
        }
      }
      continue;
    }
    if (tx.amountCents !== row.amount_cents) {
      // Never confirm a mismatch. Paystack says paid but for a different sum.
      // Nothing automated can resolve that, so it leaves the work set for a
      // human instead of being re-asked, and re-failing, on every run.
      console.error(
        `reconcile: NEEDS REVIEW ${row.reference} (booking ${row.booking_id}): paystack reports paid ${tx.amountCents}, payment row says ${row.amount_cents}`,
      );
      try {
        await settlePayment(row, "needs_review");
        needsReview += 1;
      } catch (err) {
        failed += 1;
        console.error(`reconcile: settling ${row.reference} failed: ${messageOf(err)}`);
      }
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
      console.error(`reconcile: confirming ${row.reference} failed: ${messageOf(err)}`);
      continue;
    }
    if (result.outcome === "confirmed") confirmed += 1;
    if (result.outcome === "amount-mismatch") {
      // Paystack and the payment row agree, but the payment row disagrees with
      // the booking it belongs to. Nothing was written, and nothing automated
      // can fix it, so it is settled to needs_review and leaves the work set.
      // It is not a failure of the run: a permanent throw here would bury the
      // genuine failures behind it.
      console.error(
        `reconcile: NEEDS REVIEW ${row.reference}: payment amount ${row.amount_cents} does not match the total of booking ${row.booking_id}; nothing written`,
      );
      try {
        await settlePayment(row, "needs_review");
        needsReview += 1;
      } catch (err) {
        failed += 1;
        console.error(`reconcile: settling ${row.reference} failed: ${messageOf(err)}`);
      }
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
    const review = needsReview > 0 ? `, ${needsReview} needing review` : "";
    throw new Error(`reconcile: ${confirmed} confirmed, ${failed} failed${review}`);
  }
  return confirmed;
}

/** Paystack statuses that mean the money will never arrive. */
const DEAD_STATUSES = new Set(["abandoned", "failed", "reversed"]);
/** Paystack statuses that mean a charge may still complete. */
const IN_FLIGHT_STATUSES = new Set(["ongoing", "pending", "processing", "queued"]);

/**
 * What an unpaid lookup result means once a checkout is past the sweep window.
 * An unknown reference (null) or a terminal status is dead. A transaction that
 * is still in flight must not be written off: if it later succeeds, the payment
 * would already be failed and the money discarded. A status this code has never
 * heard of is treated as dead, but reported, because an unknown value from a
 * payment provider is worth seeing.
 */
function classifyUnpaid(status: string | undefined): "dead" | "in-flight" | "unrecognised" {
  if (status === undefined || DEAD_STATUSES.has(status)) return "dead";
  if (IN_FLIGHT_STATUSES.has(status)) return "in-flight";
  return "unrecognised";
}

/**
 * Takes a payment out of the work set for good. `failed`: a final lookup found
 * the money did not land. `needs_review`: the money landed (or Paystack claims
 * it did) but the amounts disagree and nothing automated can resolve it. The
 * booking is left alone: this job never moves a booking backwards. The
 * `pending` guard means a payment that a late webhook just settled is not
 * overwritten.
 */
async function settlePayment(row: StaleRow, status: "failed" | "needs_review"): Promise<void> {
  await db.execute(sql`
    UPDATE payments SET status=${status} WHERE id=${row.payment_id} AND status='pending'`);
}
