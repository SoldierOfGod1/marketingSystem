import { randomUUID } from "node:crypto";
import { sql } from "../db/client";
import type { SQL } from "drizzle-orm";
import { commissionFor } from "../domain/commission";
import { PAYOUT_WINDOW_DAYS } from "../domain/payout";

type IdRow = { id: string };

export type ConfirmOutcome =
  | { outcome: "confirmed" }
  | { outcome: "payment-not-pending" }
  | { outcome: "booking-not-held" }
  | { outcome: "amount-mismatch" };

type BookingTotalRow = { total_cents: number };

/**
 * Turns a payment that Paystack says landed into a confirmed booking and a
 * payout. Shared by the webhook and by reconciliation so the guards exist in
 * exactly one place. Must run inside a transaction: the caller owns commit and
 * rollback, and chooses what each outcome means for its own control flow.
 *
 * `checkIn` is `unknown` because the driver returns a DATE column as a Date; it
 * is only ever passed straight back into a DATE column.
 */
export async function confirmPaidBooking(
  tx: { execute: (q: SQL) => Promise<unknown> },
  args: { paymentId: string; bookingId: string; hostId: string; amountCents: number; checkIn: unknown },
): Promise<ConfirmOutcome> {
  // The payment must be for exactly what the booking costs. Callers compare
  // Paystack's amount to the payment row, but nothing else ties the payment
  // row to its booking, so a payment of R1 against a R3750 booking would
  // otherwise confirm it. Checked here, before any write, so the invariant
  // holds however the payment row was created. The row lock keeps the total
  // from changing between this check and the writes below.
  //
  // LOCK ORDER IS DELIBERATE AND SHARED: bookings first (this lock), then
  // payments. handleChargeFailed in webhook.ts takes them in the same order;
  // reversing either side can deadlock the two (SQLSTATE 40P01). Do not reorder.
  const totals = (await tx.execute(sql`
    SELECT total_cents FROM bookings WHERE id=${args.bookingId} FOR UPDATE`)) as BookingTotalRow[];
  const total = totals[0]?.total_cents;
  if (total === undefined) throw new Error(`booking ${args.bookingId} does not exist`);
  if (args.amountCents !== total) return { outcome: "amount-mismatch" };

  // Only a pending payment may become paid, so two deliveries under
  // different ids cannot both proceed.
  const paid = await tx.execute(sql`
    UPDATE payments SET status='paid', paid_at=now()
     WHERE id=${args.paymentId} AND status='pending' RETURNING id`);
  if ((paid as IdRow[]).length === 0) return { outcome: "payment-not-pending" };

  const confirmed = await tx.execute(sql`
    UPDATE bookings SET status='confirmed', held_until=NULL
     WHERE id=${args.bookingId} AND status='held' RETURNING id`);
  if ((confirmed as IdRow[]).length === 0) {
    // Deliberate: the booking is no longer held (expired by the sweeper,
    // cancelled, refunded, or already confirmed). The money is real, so the
    // payment stays recorded. The booking is NOT resurrected:
    // its dates may now belong to another guest, and the exclusion
    // constraint would turn that into a 500 and an endless Paystack retry.
    // No payout is owed, because what is owed is a refund. handled:true
    // stops the retries; payment paid + booking not confirmed + no payout
    // is exactly the state reconciliation can find later.
    return { outcome: "booking-not-held" };
  }

  const { commissionCents, netCents } = commissionFor(args.amountCents);
  await tx.execute(sql`
    INSERT INTO payouts (id, booking_id, host_id, gross_cents, commission_cents,
                         net_cents, status, due_after)
    VALUES (${randomUUID()}, ${args.bookingId}, ${args.hostId}, ${args.amountCents},
            ${commissionCents}, ${netCents}, 'due', (${args.checkIn}::date + ${PAYOUT_WINDOW_DAYS}::int))
    ON CONFLICT (booking_id) DO NOTHING`);
  return { outcome: "confirmed" };
}
