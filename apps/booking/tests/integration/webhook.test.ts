import { describe, it, expect, beforeEach } from "vitest";
import { createHmac } from "node:crypto";
import { db, sql } from "../../src/db/client";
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

function chargeEvent(id: string, reference: string, amountCents: number) {
  return { id, event: "charge.success", data: { reference, amount: amountCents, status: "success" } };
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
                          check_in,check_out,guests,total_cents,status,held_until)
    VALUES ('b1','p1','G','g@x.co.za','0821234567','2026-11-02','2026-11-06',2,375000,'held',now()+interval '10 minutes')`);
  await db.execute(sql`
    INSERT INTO payments (id,booking_id,reference,amount_cents,status)
    VALUES ('pay1','b1','ref_1',375000,'pending')`);
});

describe("webhook signature", () => {
  it("accepts a correctly signed body", () => {
    const { raw, sig } = signed(chargeEvent("e1", "ref_1", 375000));
    expect(verifySignature(raw, sig, SECRET)).toBe(true);
  });

  it("rejects a tampered body", () => {
    const { sig } = signed(chargeEvent("e1", "ref_1", 375000));
    expect(verifySignature('{"amount":1}', sig, SECRET)).toBe(false);
  });

  it("rejects a missing signature", () => {
    const { raw } = signed(chargeEvent("e1", "ref_1", 375000));
    expect(verifySignature(raw, null, SECRET)).toBe(false);
  });
});

describe("webhook handling", () => {
  it("confirms the booking and writes one payout", async () => {
    const { raw, sig } = signed(chargeEvent("e1", "ref_1", 375000));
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
    const { raw, sig } = signed(chargeEvent("e1", "ref_1", 375000));
    await handleWebhook(raw, sig);
    const second = await handleWebhook(raw, sig);

    expect(second.handled).toBe(false);
    expect(second.reason).toMatch(/already/);
    expect(await count("payouts")).toBe(1);
    expect(await count("webhook_events")).toBe(1);
  });

  it("refuses an event whose amount does not match the booking", async () => {
    const { raw, sig } = signed(chargeEvent("e9", "ref_1", 100));
    const r = await handleWebhook(raw, sig);
    expect(r.handled).toBe(false);
    expect(r.reason).toMatch(/amount/);
  });

  it("refuses an unsigned request outright", async () => {
    const { raw } = signed(chargeEvent("e2", "ref_1", 375000));
    const r = await handleWebhook(raw, null);
    expect(r.handled).toBe(false);
    expect(r.reason).toMatch(/signature/);
  });

  // Pins the reordering: a rejected event must not lock out a corrected delivery.
  it("records nothing for a rejected event, so a corrected delivery still works", async () => {
    const bad = signed(chargeEvent("e9", "ref_1", 100));
    await handleWebhook(bad.raw, bad.sig);
    expect(await count("webhook_events")).toBe(0);

    const good = signed(chargeEvent("e9", "ref_1", 375000));
    const r = await handleWebhook(good.raw, good.sig);
    expect(r.handled).toBe(true);
  });

  it("changes nothing else for a rejected event", async () => {
    const { raw, sig } = signed(chargeEvent("e9", "ref_1", 100));
    await handleWebhook(raw, sig);

    const b = await one<BookingRow>(sql`SELECT status FROM bookings WHERE id='b1'`);
    expect(b.status).toBe("held");
    const pay = await one<BookingRow>(sql`SELECT status FROM payments WHERE id='pay1'`);
    expect(pay.status).toBe("pending");
    expect(await count("payouts")).toBe(0);
  });
});
