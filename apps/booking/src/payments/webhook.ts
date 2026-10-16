import { createHmac, timingSafeEqual, randomUUID } from "node:crypto";
import { db, sql } from "../db/client";
import { sqlState } from "../db/errors";
import { commissionFor } from "../domain/commission";

export class HostNotFoundError extends Error {}

type PaymentRow = {
  id: string;
  booking_id: string;
  amount_cents: number;
  payment_status: string;
  property_id: string;
  check_in: Date | string;
};

type HostRow = { host_id: string };
type IdRow = { id: string };

// Paystack's webhook body has two top-level keys, `event` and `data`. There is
// no top-level event id; the transaction id is data.id.
type ChargeEvent = {
  event: string;
  data: { id: string | number; reference: string; amount: number; status: string };
};

type Outcome = { handled: boolean; reason?: string };

const NOT_PENDING: Outcome = { handled: false, reason: "payment is not pending" };

/** Thrown inside the transaction to roll it back when another delivery won the race. */
class PaymentNotPendingError extends Error {}

function malformed(parsed: unknown): string | undefined {
  const data = (parsed as { data?: Record<string, unknown> } | null)?.data;
  if (typeof data !== "object" || data === null) return "missing data";
  const id = data.id;
  const idOk = (typeof id === "string" && id !== "") || (typeof id === "number" && Number.isFinite(id));
  if (!idOk) return "missing data.id";
  if (typeof data.reference !== "string" || data.reference === "") return "missing data.reference";
  return undefined;
}

/**
 * Anyone can POST to a webhook URL. Paystack signs every call with HMAC-SHA512
 * over the exact raw body. Compared in constant time, because comparing
 * signatures with === leaks their contents one byte at a time.
 */
export function verifySignature(rawBody: string, signature: string | null, secret: string): boolean {
  if (!signature) return false;
  const expected = createHmac("sha512", secret).update(rawBody).digest("hex");
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(signature, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export async function handleWebhook(
  rawBody: string,
  signature: string | null,
): Promise<Outcome> {
  const secret = process.env.PAYSTACK_SECRET_KEY;
  if (!secret) throw new Error("PAYSTACK_SECRET_KEY is not set");

  if (!verifySignature(rawBody, signature, secret)) {
    return { handled: false, reason: "bad signature" };
  }

  const parsed: unknown = JSON.parse(rawBody);
  const eventName = (parsed as { event?: unknown } | null)?.event;
  if (eventName !== "charge.success") {
    return { handled: false, reason: `ignored event ${String(eventName)}` };
  }
  const problem = malformed(parsed);
  if (problem) return { handled: false, reason: `malformed event: ${problem}` };
  const event = parsed as ChargeEvent;

  // Scoped by event type so a later charge.refunded for the same transaction
  // cannot collide with this charge.success.
  const eventKey = `${event.event}:${event.data.id}`;

  // Validate first: a rejected event must leave no webhook_events row, so a
  // corrected delivery of the same event is not locked out.
  const payRows = await db.execute(sql`
    SELECT p.id, p.booking_id, p.amount_cents, p.status AS payment_status,
           b.property_id, b.check_in
      FROM payments p JOIN bookings b ON b.id = p.booking_id
     WHERE p.reference = ${event.data.reference}`);
  const pay = (payRows as unknown as PaymentRow[])[0];
  if (!pay) return { handled: false, reason: "unknown reference" };

  if (pay.amount_cents !== event.data.amount) {
    return { handled: false, reason: "amount does not match the booking" };
  }

  // A genuine replay is answered as such; the primary key below stays the
  // backstop for two copies racing past this read.
  const seen = await db.execute(sql`SELECT event_id FROM webhook_events WHERE event_id = ${eventKey}`);
  if ((seen as unknown as unknown[]).length > 0) {
    return { handled: false, reason: "already processed" };
  }

  if (pay.payment_status !== "pending") return NOT_PENDING;

  const hostRows = await db.execute(sql`
    SELECT host_id FROM properties WHERE id = ${pay.property_id}`);
  const host = (hostRows as unknown as HostRow[])[0];
  if (!host) throw new HostNotFoundError(`no host for property ${pay.property_id}`);

  const { commissionCents, netCents } = commissionFor(pay.amount_cents);

  // One transaction: the idempotency record and every write it authorises
  // commit together or not at all. A crash partway through leaves the event
  // unrecorded, so Paystack's retry is processed rather than ignored.
  try {
    return await db.transaction(async (tx): Promise<Outcome> => {
      // The primary key is the idempotency gate; a replay raises 23505 here,
      // before any state change, and the transaction rolls back.
      await tx.execute(sql`
        INSERT INTO webhook_events (event_id, kind) VALUES (${eventKey}, ${event.event})`);

      // Only a pending payment may become paid, so two deliveries under
      // different ids cannot both proceed.
      const paid = await tx.execute(sql`
        UPDATE payments SET status='paid', paid_at=now()
         WHERE id=${pay.id} AND status='pending' RETURNING id`);
      if ((paid as unknown as IdRow[]).length === 0) throw new PaymentNotPendingError();

      const confirmed = await tx.execute(sql`
        UPDATE bookings SET status='confirmed', held_until=NULL
         WHERE id=${pay.booking_id} AND status='held' RETURNING id`);
      if ((confirmed as unknown as IdRow[]).length === 0) {
        // Deliberate: the booking is no longer held (expired by the sweeper,
        // cancelled, refunded, or already confirmed). The money is real, so the
        // payment and the event stay recorded. The booking is NOT resurrected:
        // its dates may now belong to another guest, and the exclusion
        // constraint would turn that into a 500 and an endless Paystack retry.
        // No payout is owed, because what is owed is a refund. handled:true
        // stops the retries; payment paid + booking not confirmed + no payout
        // is exactly the state reconciliation can find later.
        return {
          handled: true,
          reason: "booking is no longer held; payment recorded, needs refund or manual review",
        };
      }

      await tx.execute(sql`
        INSERT INTO payouts (id, booking_id, host_id, gross_cents, commission_cents,
                             net_cents, status, due_after)
        VALUES (${randomUUID()}, ${pay.booking_id}, ${host.host_id}, ${pay.amount_cents},
                ${commissionCents}, ${netCents}, 'due', ${pay.check_in})
        ON CONFLICT (booking_id) DO NOTHING`);
      return { handled: true };
    });
  } catch (err) {
    if (err instanceof PaymentNotPendingError) return NOT_PENDING;
    if (sqlState(err) === "23505") {
      return { handled: false, reason: "already processed" };
    }
    throw err;
  }
}
