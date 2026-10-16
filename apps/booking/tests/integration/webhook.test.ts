import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { createHmac } from "node:crypto";
import { db, sql } from "../../src/db/client";
import { PAYOUT_WINDOW_DAYS } from "../../src/domain/payout";
import { createHold } from "../../src/domain/booking";
import { daysFromToday } from "../future";
import { verifySignature, handleWebhook } from "../../src/payments/webhook";

const SECRET = "sk_test_secret";
process.env.PAYSTACK_SECRET_KEY = SECRET;

type BookingRow = { status: string };
type PayoutRow = { gross_cents: number; commission_cents: number; net_cents: number };
type CountRow = { n: number };

function signed(body: unknown) {
  const raw = JSON.stringify(body);
  const sig = createHmac("sha512", SECRET).update(raw).digest("hex");
  return { raw, sig };
}

function chargeEvent(txId: number, reference: string, amountCents: number) {
  return { event: "charge.success", data: { id: txId, reference, amount: amountCents, status: "success" } };
}

async function one<T>(query: ReturnType<typeof sql>): Promise<T> {
  const row = (await db.execute(query) as unknown as T[])[0];
  if (row === undefined) throw new Error("expected a row, got none");
  return row;
}

async function count(table: "webhook_events" | "payouts"): Promise<number> {
  const row = await one<CountRow>(
    table === "payouts"
      ? sql`SELECT count(*)::int AS n FROM payouts`
      : sql`SELECT count(*)::int AS n FROM webhook_events`,
  );
  return row.n;
}

beforeEach(async () => {
  await db.execute(sql`DELETE FROM webhook_events`);
  await db.execute(sql`DELETE FROM payouts`);
  await db.execute(sql`DELETE FROM payments`);
  await db.execute(sql`DELETE FROM bookings`);
  await db.execute(sql`DELETE FROM properties`);
  await db.execute(sql`DELETE FROM hosts`);
  await db.execute(sql`INSERT INTO hosts (id,name,email) VALUES ('h1','Host','h@x.co.za')`);
  await db.execute(sql`
    INSERT INTO properties (id,host_id,name,suburb,base_rate_cents,max_guests)
    VALUES ('p1','h1','Cottage','Ballito',85000,4)`);
  await db.execute(sql`
    INSERT INTO bookings (id,property_id,guest_name,guest_email,guest_phone,
                          check_in,check_out,guests,nightly_cents,total_cents,status,held_until)
    VALUES ('b1','p1','G','g@x.co.za','0821234567','2026-11-02','2026-11-06',2,375000,375000,'held',now()+interval '10 minutes')`);
  await db.execute(sql`
    INSERT INTO payments (id,booking_id,reference,amount_cents,status)
    VALUES ('pay1','b1','ref_1',375000,'pending')`);
});

describe("webhook signature", () => {
  it("accepts a correctly signed body", () => {
    const { raw, sig } = signed(chargeEvent(125986431, "ref_1", 375000));
    expect(verifySignature(raw, sig, SECRET)).toBe(true);
  });

  it("rejects a tampered body", () => {
    const { sig } = signed(chargeEvent(125986431, "ref_1", 375000));
    expect(verifySignature('{"amount":1}', sig, SECRET)).toBe(false);
  });

  it("rejects a missing signature", () => {
    const { raw } = signed(chargeEvent(125986431, "ref_1", 375000));
    expect(verifySignature(raw, null, SECRET)).toBe(false);
  });
});

describe("webhook handling", () => {
  it("confirms the booking and writes one payout", async () => {
    const { raw, sig } = signed(chargeEvent(125986431, "ref_1", 375000));
    const r = await handleWebhook(raw, sig);
    expect(r.handled).toBe(true);

    const b = await one<BookingRow>(sql`SELECT status FROM bookings WHERE id='b1'`);
    expect(b.status).toBe("confirmed");

    const p = await one<PayoutRow>(sql`SELECT * FROM payouts WHERE booking_id='b1'`);
    expect(p.gross_cents).toBe(375000);
    expect(p.commission_cents).toBe(45000); // 12%
    expect(p.net_cents).toBe(330000);
  });

  // Review Focus 2: Paystack retries. Twice must equal once.
  it("ignores the same event arriving twice", async () => {
    const { raw, sig } = signed(chargeEvent(125986431, "ref_1", 375000));
    await handleWebhook(raw, sig);
    const second = await handleWebhook(raw, sig);

    expect(second.handled).toBe(false);
    expect(second.reason).toMatch(/already/);
    expect(await count("payouts")).toBe(1);
    expect(await count("webhook_events")).toBe(1);
  });

  it("refuses an event whose amount does not match the booking", async () => {
    const { raw, sig } = signed(chargeEvent(125986439, "ref_1", 100));
    const r = await handleWebhook(raw, sig);
    expect(r.handled).toBe(false);
    expect(r.reason).toMatch(/amount/);
  });

  it("refuses a signed body with no data.id and records nothing", async () => {
    const { raw, sig } = signed({
      event: "charge.success",
      data: { reference: "ref_1", amount: 375000, status: "success" },
    });
    const r = await handleWebhook(raw, sig);
    expect(r.handled).toBe(false);
    expect(r.reason).toMatch(/data\.id/);
    expect(await count("webhook_events")).toBe(0);
    expect((await one<BookingRow>(sql`SELECT status FROM bookings WHERE id='b1'`)).status).toBe("held");
  });

  it("refuses a payment that is already paid and leaves the booking alone", async () => {
    await db.execute(sql`UPDATE payments SET status='paid' WHERE id='pay1'`);
    const { raw, sig } = signed(chargeEvent(1259864350, "ref_1", 375000));
    const r = await handleWebhook(raw, sig);
    expect(r.handled).toBe(false);
    expect(r.reason).toMatch(/not pending/);
    expect((await one<BookingRow>(sql`SELECT status FROM bookings WHERE id='b1'`)).status).toBe("held");
    expect(await count("webhook_events")).toBe(0);
  });

  it.each(["cancelled", "expired"])(
    "records the payment but does not resurrect a %s booking",
    async (status) => {
      await db.execute(sql`UPDATE bookings SET status=${status}, held_until=NULL WHERE id='b1'`);
      const { raw, sig } = signed(chargeEvent(1259864351, "ref_1", 375000));
      const r = await handleWebhook(raw, sig);
      expect(r.handled).toBe(true);
      expect(r.reason).toMatch(/review/);
      expect((await one<BookingRow>(sql`SELECT status FROM payments WHERE id='pay1'`)).status).toBe("paid");
      expect((await one<BookingRow>(sql`SELECT status FROM bookings WHERE id='b1'`)).status).toBe(status);
      expect(await count("payouts")).toBe(0);
    },
  );

  // Pins the transaction: a failure after the webhook_events insert must undo it.
  it("rolls everything back when a later statement fails", async () => {
    await db.execute(sql`
      CREATE OR REPLACE FUNCTION fail_payout_insert() RETURNS trigger LANGUAGE plpgsql AS
      $$ BEGIN RAISE EXCEPTION 'payout insert refused'; END $$`);
    try {
      await db.execute(sql`
        CREATE TRIGGER fail_payout BEFORE INSERT ON payouts
        FOR EACH ROW EXECUTE FUNCTION fail_payout_insert()`);
      const { raw, sig } = signed(chargeEvent(1259864352, "ref_1", 375000));
      await expect(handleWebhook(raw, sig)).rejects.toThrow();

      expect(await count("webhook_events")).toBe(0);
      expect((await one<BookingRow>(sql`SELECT status FROM bookings WHERE id='b1'`)).status).toBe("held");
      expect((await one<BookingRow>(sql`SELECT status FROM payments WHERE id='pay1'`)).status).toBe("pending");
    } finally {
      await db.execute(sql`DROP TRIGGER IF EXISTS fail_payout ON payouts`);
      await db.execute(sql`DROP FUNCTION IF EXISTS fail_payout_insert()`);
    }
  });

  it("refuses an unsigned request outright", async () => {
    const { raw } = signed(chargeEvent(125986432, "ref_1", 375000));
    const r = await handleWebhook(raw, null);
    expect(r.handled).toBe(false);
    expect(r.reason).toMatch(/signature/);
  });

  // Pins the reordering: a rejected event must not lock out a corrected delivery.
  it("records nothing for a rejected event, so a corrected delivery still works", async () => {
    const bad = signed(chargeEvent(125986439, "ref_1", 100));
    await handleWebhook(bad.raw, bad.sig);
    expect(await count("webhook_events")).toBe(0);

    const good = signed(chargeEvent(125986439, "ref_1", 375000));
    const r = await handleWebhook(good.raw, good.sig);
    expect(r.handled).toBe(true);
  });

  it("changes nothing else for a rejected event", async () => {
    const { raw, sig } = signed(chargeEvent(125986439, "ref_1", 100));
    await handleWebhook(raw, sig);

    const b = await one<BookingRow>(sql`SELECT status FROM bookings WHERE id='b1'`);
    expect(b.status).toBe("held");
    const pay = await one<BookingRow>(sql`SELECT status FROM payments WHERE id='pay1'`);
    expect(pay.status).toBe("pending");
    expect(await count("payouts")).toBe(0);
  });
});

// The payment row and Paystack can agree with each other while both disagree
// with the booking: R1 charged for a R3750 stay.
describe("webhook: payment against its own booking", () => {
  it("refuses a payment below the booking total, even when Paystack agrees with it", async () => {
    await db.execute(sql`UPDATE payments SET amount_cents=100 WHERE id='pay1'`);
    const { raw, sig } = signed(chargeEvent(125986440, "ref_1", 100));
    const r = await handleWebhook(raw, sig);

    expect(r.handled).toBe(false);
    expect(r.reason).toMatch(/booking total/);
    expect((await one<BookingRow>(sql`SELECT status FROM bookings WHERE id='b1'`)).status).toBe("held");
    expect((await one<BookingRow>(sql`SELECT status FROM payments WHERE id='pay1'`)).status).toBe("pending");
    expect(await count("payouts")).toBe(0);
    expect(await count("webhook_events")).toBe(0);
  });
});

describe("webhook: when the host becomes payable", () => {
  it("sets due_after to check-in plus the payout window, not to check-in itself", async () => {
    const { raw, sig } = signed(chargeEvent(125986441, "ref_1", 375000));
    await handleWebhook(raw, sig);
    const p = await one<{ due: string }>(
      sql`SELECT to_char(due_after, 'YYYY-MM-DD') AS due FROM payouts WHERE booking_id='b1'`);
    const expected = new Date(Date.parse("2026-11-02T00:00:00Z") + PAYOUT_WINDOW_DAYS * 86_400_000)
      .toISOString().slice(0, 10);
    expect(p.due).toBe(expected);
    expect(PAYOUT_WINDOW_DAYS).toBeGreaterThan(0);
  });
});

function failedEvent(txId: number, reference: string) {
  return { event: "charge.failed", data: { id: txId, reference, amount: 375000, status: "failed" } };
}

const statusOf = async (table: "bookings" | "payments", id: string) =>
  (await one<BookingRow>(
    table === "bookings"
      ? sql`SELECT status FROM bookings WHERE id=${id}`
      : sql`SELECT status FROM payments WHERE id=${id}`,
  )).status;

describe("webhook: a declined payment", () => {
  const guest = { name: "Thandi", email: "t@x.co.za", phone: "0821234567" };

  it("cancels the held booking, fails the payment, writes no payout, and frees the dates", async () => {
    const checkIn = daysFromToday(30);
    const checkOut = daysFromToday(34);
    await db.execute(sql`
      UPDATE bookings SET check_in=${checkIn}::date, check_out=${checkOut}::date WHERE id='b1'`);

    const { raw, sig } = signed(failedEvent(777001, "ref_1"));
    const r = await handleWebhook(raw, sig);

    expect(r.handled).toBe(true);
    expect(await statusOf("bookings", "b1")).toBe("cancelled");
    expect(await statusOf("payments", "pay1")).toBe("failed");
    expect(await count("payouts")).toBe(0);
    // What matters to the business: the nights can be booked again.
    await expect(
      createHold({ propertyId: "p1", checkIn, checkOut, guests: 2, guest }),
    ).resolves.toBeTruthy();
  });

  it("changes nothing when the same failure is delivered again", async () => {
    const { raw, sig } = signed(failedEvent(777002, "ref_1"));
    await handleWebhook(raw, sig);
    const second = await handleWebhook(raw, sig);

    expect(second.handled).toBe(false);
    expect(second.reason).toMatch(/already/);
    expect(await statusOf("bookings", "b1")).toBe("cancelled");
    expect(await statusOf("payments", "pay1")).toBe("failed");
    expect(await count("webhook_events")).toBe(1);
  });

  it("leaves an already-confirmed booking confirmed", async () => {
    await db.execute(sql`UPDATE bookings SET status='confirmed', held_until=NULL WHERE id='b1'`);
    await db.execute(sql`UPDATE payments SET status='paid', paid_at=now() WHERE id='pay1'`);
    const { raw, sig } = signed(failedEvent(777003, "ref_1"));
    const r = await handleWebhook(raw, sig);

    expect(r.handled).toBe(false);
    expect(await statusOf("bookings", "b1")).toBe("confirmed");
    expect(await statusOf("payments", "pay1")).toBe("paid");
  });

  it("does not alter a booking that is no longer held, even if its payment is still pending", async () => {
    await db.execute(sql`UPDATE bookings SET status='confirmed', held_until=NULL WHERE id='b1'`);
    const { raw, sig } = signed(failedEvent(777004, "ref_1"));
    const r = await handleWebhook(raw, sig);

    expect(r.handled).toBe(true);
    expect(await statusOf("bookings", "b1")).toBe("confirmed");
    expect(await count("payouts")).toBe(0);
  });

  it("refuses an unsigned failure and changes nothing", async () => {
    const { raw } = signed(failedEvent(777005, "ref_1"));
    const r = await handleWebhook(raw, null);
    expect(r.handled).toBe(false);
    expect(await statusOf("bookings", "b1")).toBe("held");
  });

  it("rolls back when a later statement fails, so the retry is processed", async () => {
    await db.execute(sql`
      CREATE OR REPLACE FUNCTION fail_cancel() RETURNS trigger LANGUAGE plpgsql AS
      $$ BEGIN RAISE EXCEPTION 'cancel refused'; END $$`);
    try {
      await db.execute(sql`
        CREATE TRIGGER fail_cancel_trg BEFORE UPDATE ON bookings
        FOR EACH ROW EXECUTE FUNCTION fail_cancel()`);
      const { raw, sig } = signed(failedEvent(777006, "ref_1"));
      await expect(handleWebhook(raw, sig)).rejects.toThrow();
      expect(await count("webhook_events")).toBe(0);
      expect(await statusOf("payments", "pay1")).toBe("pending");
      expect(await statusOf("bookings", "b1")).toBe("held");
    } finally {
      await db.execute(sql`DROP TRIGGER IF EXISTS fail_cancel_trg ON bookings`);
      await db.execute(sql`DROP FUNCTION IF EXISTS fail_cancel()`);
    }
  });
});

describe("webhook: a charge that succeeds after a decline", () => {
  afterEach(() => vi.restoreAllMocks());

  it("writes nothing, leaves the booking cancelled, and says so loudly", async () => {
    const failed = signed(failedEvent(888001, "ref_1"));
    await handleWebhook(failed.raw, failed.sig);

    // The guest retries another card on the same Paystack page and it works.
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const late = signed(chargeEvent(888002, "ref_1", 375000));
    const r = await handleWebhook(late.raw, late.sig);

    expect(r.handled).toBe(false);
    expect(await count("payouts")).toBe(0);
    expect(await statusOf("bookings", "b1")).toBe("cancelled");
    expect(await statusOf("payments", "pay1")).toBe("failed");
    const logged = spy.mock.calls.flat().join(" ");
    expect(logged).toMatch(/NOT ACTED ON charge\.success/);
    expect(logged).toMatch(/reference=ref_1/);
    expect(logged).toMatch(/booking=b1/);
    expect(logged).toMatch(/amount=375000/);
    expect(logged).toMatch(/not pending/);
  });

  it("logs when a payment that disagrees with its booking total is refused", async () => {
    await db.execute(sql`UPDATE payments SET amount_cents=100 WHERE id='pay1'`);
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { raw, sig } = signed(chargeEvent(888003, "ref_1", 100));
    const r = await handleWebhook(raw, sig);
    expect(r.handled).toBe(false);
    expect(spy.mock.calls.flat().join(" ")).toMatch(/NOT ACTED ON.*reference=ref_1.*booking total/);
  });

  it("logs when a paid charge lands on a booking that is no longer held", async () => {
    await db.execute(sql`UPDATE bookings SET status='expired', held_until=NULL WHERE id='b1'`);
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { raw, sig } = signed(chargeEvent(888004, "ref_1", 375000));
    await handleWebhook(raw, sig);
    expect(spy.mock.calls.flat().join(" ")).toMatch(/NOT ACTED ON.*booking=b1.*no longer held/);
  });
});
