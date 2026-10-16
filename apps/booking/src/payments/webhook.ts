import { createHmac, timingSafeEqual, randomUUID } from "node:crypto";
import { db, sql } from "../db/client";
import { sqlState } from "../db/errors";
import { commissionFor } from "../domain/commission";

export class HostNotFoundError extends Error {}

type PaymentRow = {
  id: string;
  booking_id: string;
  amount_cents: number;
  property_id: string;
  check_in: Date | string;
};

type HostRow = { host_id: string };

type ChargeEvent = {
  id: string;
  event: string;
  data: { reference: string; amount: number; status: string };
};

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
): Promise<{ handled: boolean; reason?: string }> {
  const secret = process.env.PAYSTACK_SECRET_KEY;
  if (!secret) throw new Error("PAYSTACK_SECRET_KEY is not set");

  if (!verifySignature(rawBody, signature, secret)) {
    return { handled: false, reason: "bad signature" };
  }

  const event = JSON.parse(rawBody) as ChargeEvent;

  if (event.event !== "charge.success") {
    return { handled: false, reason: `ignored event ${event.event}` };
  }

  // Validate first: a rejected event must leave no webhook_events row, so a
  // corrected delivery of the same event id is not locked out.
  const payRows = await db.execute(sql`
    SELECT p.id, p.booking_id, p.amount_cents, b.property_id, b.check_in
      FROM payments p JOIN bookings b ON b.id = p.booking_id
     WHERE p.reference = ${event.data.reference}`);
  const pay = (payRows as unknown as PaymentRow[])[0];
  if (!pay) return { handled: false, reason: "unknown reference" };

  if (pay.amount_cents !== event.data.amount) {
    return { handled: false, reason: "amount does not match the booking" };
  }

  const hostRows = await db.execute(sql`
    SELECT host_id FROM properties WHERE id = ${pay.property_id}`);
  const host = (hostRows as unknown as HostRow[])[0];
  if (!host) throw new HostNotFoundError(`no host for property ${pay.property_id}`);

  const { commissionCents, netCents } = commissionFor(pay.amount_cents);

  // One transaction: the idempotency record and every write it authorises
  // commit together or not at all. A crash partway through leaves the event
  // unrecorded, so Paystack's retry is processed rather than ignored.
  try {
    await db.transaction(async (tx) => {
      // The primary key is the idempotency gate; a replay raises 23505 here,
      // before any state change, and the transaction rolls back.
      await tx.execute(sql`
        INSERT INTO webhook_events (event_id, kind) VALUES (${event.id}, ${event.event})`);
      await tx.execute(sql`
        UPDATE payments SET status='paid', paid_at=now() WHERE id=${pay.id}`);
      await tx.execute(sql`
        UPDATE bookings SET status='confirmed', held_until=NULL WHERE id=${pay.booking_id}`);
      await tx.execute(sql`
        INSERT INTO payouts (id, booking_id, host_id, gross_cents, commission_cents,
                             net_cents, status, due_after)
        VALUES (${randomUUID()}, ${pay.booking_id}, ${host.host_id}, ${pay.amount_cents},
                ${commissionCents}, ${netCents}, 'due', ${pay.check_in})
        ON CONFLICT (booking_id) DO NOTHING`);
    });
  } catch (err) {
    if (sqlState(err) === "23505") {
      return { handled: false, reason: "already processed" };
    }
    throw err;
  }

  return { handled: true };
}
