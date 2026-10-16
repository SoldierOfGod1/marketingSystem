import { randomUUID } from "node:crypto";
import { sql } from "../db/client";
import type { SQL } from "drizzle-orm";
import { commissionFor } from "../domain/commission";

type IdRow = { id: string };

export type ConfirmOutcome =
  | { outcome: "confirmed" }
  | { outcome: "payment-not-pending" }
  | { outcome: "booking-not-held" };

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
            ${commissionCents}, ${netCents}, 'due', ${args.checkIn})
    ON CONFLICT (booking_id) DO NOTHING`);
  return { outcome: "confirmed" };
}
