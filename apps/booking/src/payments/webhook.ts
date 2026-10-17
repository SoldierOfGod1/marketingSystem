import { createHmac, timingSafeEqual } from "node:crypto";
import { db, sql } from "../db/client";
import { sqlState } from "../db/errors";
import { confirmPaidBooking } from "./confirm";

export class HostNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "HostNotFoundError";
  }
}

type PaymentRow = {
  id: string;
  booking_id: string;
  amount_cents: number;
  payment_status: string;
  property_id: string;
  check_in: Date | string;
};

type HostRow = { host_id: string };

// Paystack's webhook body has two top-level keys, `event` and `data`. There is
// no top-level event id; the transaction id is data.id.
type ChargeEvent = {
  event: string;
  data: { id: string | number; reference: string; amount: number; status: string };
};

type Outcome = { handled: boolean; reason?: string };

const NOT_PENDING: Outcome = { handled: false, reason: "payment is not pending" };

/**
 * THE LOUDEST LINES IN THIS FILE. These are the only places in the engine where
 * Paystack says money moved and the system then does nothing about it: no
 * confirmation, no payout, no state change. Silence here means a guest has paid
 * for nights that may belong to someone else, and nobody ever finds out. Every
 * branch that declines to act on a charge goes through this, so each one names
 * the reference, the booking, the amount and the reason on stderr.
 */
function declined(event: ChargeEvent, pay: PaymentRow, outcome: Outcome): Outcome {
  console.error(
    `webhook: NOT ACTED ON ${event.event} reference=${event.data.reference} booking=${pay.booking_id} ` +
      `amount=${event.data.amount} payment_status=${pay.payment_status}: ${outcome.reason ?? "no reason"}`,
  );
  return outcome;
}

/** Thrown inside the transaction to roll it back when another delivery won the race. */
class PaymentNotPendingError extends Error {
  constructor(message?: string) {
    super(message);
    this.name = "PaymentNotPendingError";
  }
}

/**
 * Thrown inside the transaction when the payment does not match its booking's
 * total. Rolling back also discards the webhook_events row, so the event is not
 * marked as processed.
 */
class PaymentBookingMismatchError extends Error {
  constructor(message?: string) {
    super(message);
    this.name = "PaymentBookingMismatchError";
  }
}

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

async function findPayment(reference: string): Promise<PaymentRow | undefined> {
  const payRows = await db.execute(sql`
    SELECT p.id, p.booking_id, p.amount_cents, p.status AS payment_status,
           b.property_id, b.check_in
      FROM payments p JOIN bookings b ON b.id = p.booking_id
     WHERE p.reference = ${reference}`);
  return (payRows as unknown as PaymentRow[])[0];
}

async function alreadyProcessed(eventKey: string): Promise<boolean> {
  const seen = await db.execute(sql`SELECT event_id FROM webhook_events WHERE event_id = ${eventKey}`);
  return (seen as unknown as unknown[]).length > 0;
}

/**
 * A declined payment frees the dates at once: the payment becomes failed and
 * the held booking becomes cancelled, in one transaction with the idempotency
 * record. No payout is written. The amount is not compared: nothing was
 * charged, so a wrong figure on a failure cannot cost anyone money.
 */
async function handleChargeFailed(event: ChargeEvent): Promise<Outcome> {
  const eventKey = `${event.event}:${event.data.id}`;

  const pay = await findPayment(event.data.reference);
  if (!pay) return { handled: false, reason: "unknown reference" };
  if (await alreadyProcessed(eventKey)) return { handled: false, reason: "already processed" };
  if (pay.payment_status !== "pending") return declined(event, pay, NOT_PENDING);

  try {
    return await db.transaction(async (tx): Promise<Outcome> => {
      await tx.execute(sql`
        INSERT INTO webhook_events (event_id, kind) VALUES (${eventKey}, ${event.event})`);

      // LOCK ORDER IS DELIBERATE AND SHARED: bookings first, then payments.
      // confirmPaidBooking (success webhook and reconciliation) locks the
      // booking row before it touches the payment. Taking them in the opposite
      // order here can deadlock against it (SQLSTATE 40P01). Do not reorder.
      const cancelled = await tx.execute(sql`
        UPDATE bookings SET status='cancelled', held_until=NULL
         WHERE id=${pay.booking_id} AND status='held' RETURNING id`);

      const failed = await tx.execute(sql`
        UPDATE payments SET status='failed'
         WHERE id=${pay.id} AND status='pending' RETURNING id`);
      if ((failed as unknown as unknown[]).length === 0) throw new PaymentNotPendingError();

      if ((cancelled as unknown as unknown[]).length === 0) {
        // Not held any more (expired, confirmed, refunded...): leave it exactly
        // as it is. The payment is recorded as failed; the event is recorded so
        // Paystack stops retrying.
        return { handled: true, reason: "booking is no longer held; left unchanged" };
      }
      return { handled: true };
    });
  } catch (err) {
    if (err instanceof PaymentNotPendingError) return declined(event, pay, NOT_PENDING);
    if (sqlState(err) === "23505") return { handled: false, reason: "already processed" };
    throw err;
  }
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
  if (eventName !== "charge.success" && eventName !== "charge.failed") {
    return { handled: false, reason: `ignored event ${String(eventName)}` };
  }
  const problem = malformed(parsed);
  if (problem) return { handled: false, reason: `malformed event: ${problem}` };
  const event = parsed as ChargeEvent;
  if (event.event === "charge.failed") return handleChargeFailed(event);

  // Scoped by event type so a later charge.refunded for the same transaction
  // cannot collide with this charge.success.
  const eventKey = `${event.event}:${event.data.id}`;

  // Validate first: a rejected event must leave no webhook_events row, so a
  // corrected delivery of the same event is not locked out.
  const pay = await findPayment(event.data.reference);
  if (!pay) return { handled: false, reason: "unknown reference" };

  if (pay.amount_cents !== event.data.amount) {
    return declined(event, pay, { handled: false, reason: "amount does not match the booking" });
  }

  // A genuine replay is answered as such; the primary key below stays the
  // backstop for two copies racing past this read.
  if (await alreadyProcessed(eventKey)) {
    return { handled: false, reason: "already processed" };
  }

  if (pay.payment_status !== "pending") return declined(event, pay, NOT_PENDING);

  const hostRows = await db.execute(sql`
    SELECT host_id FROM properties WHERE id = ${pay.property_id}`);
  const host = (hostRows as unknown as HostRow[])[0];
  if (!host) throw new HostNotFoundError(`no host for property ${pay.property_id}`);

  // One transaction: the idempotency record and every write it authorises
  // commit together or not at all. A crash partway through leaves the event
  // unrecorded, so Paystack's retry is processed rather than ignored.
  try {
    return await db.transaction(async (tx): Promise<Outcome> => {
      // The primary key is the idempotency gate; a replay raises 23505 here,
      // before any state change, and the transaction rolls back.
      await tx.execute(sql`
        INSERT INTO webhook_events (event_id, kind) VALUES (${eventKey}, ${event.event})`);

      const result = await confirmPaidBooking(tx, {
        paymentId: pay.id,
        bookingId: pay.booking_id,
        hostId: host.host_id,
        amountCents: pay.amount_cents,
        checkIn: pay.check_in,
      });
      if (result.outcome === "payment-not-pending") throw new PaymentNotPendingError();
      if (result.outcome === "amount-mismatch") throw new PaymentBookingMismatchError();
      if (result.outcome === "booking-not-held") {
        // The payment and the event stay recorded; handled:true stops Paystack's
        // retries. See confirmPaidBooking for why the booking is not resurrected.
        return declined(event, pay, {
          handled: true,
          reason: "booking is no longer held; payment recorded, needs refund or manual review",
        });
      }
      return { handled: true };
    });
  } catch (err) {
    if (err instanceof PaymentNotPendingError) return declined(event, pay, NOT_PENDING);
    if (err instanceof PaymentBookingMismatchError) {
      return declined(event, pay, {
        handled: false,
        reason: "payment amount does not match the booking total",
      });
    }
    if (sqlState(err) === "23505") {
      return { handled: false, reason: "already processed" };
    }
    throw err;
  }
}
