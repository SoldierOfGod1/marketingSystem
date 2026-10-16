import { describe, it, expect, beforeEach } from "vitest";
import { db, sql } from "../../src/db/client";
import { daysFromToday } from "../future";
import {
  createHold, createPayment, BookingNotFoundError, BookingNotHeldError, PaymentAlreadyExistsError,
} from "../../src/domain/booking";

type PaymentRow = { reference: string; amount_cents: number; status: string };
type CountRow = { n: number };

async function one<T>(query: ReturnType<typeof sql>): Promise<T> {
  const row = (await db.execute(query) as unknown as T[])[0];
  if (row === undefined) throw new Error("expected a row, got none");
  return row;
}

const guest = { name: "Thandi", email: "t@x.co.za", phone: "0821234567" };
const stay = { propertyId: "p1", checkIn: daysFromToday(30), checkOut: daysFromToday(34), guests: 2 };

/** A stand-in for Paystack that records what it was asked, so no test touches the network. */
function fakePaystack() {
  const calls: { reference: string; amountCents: number; email: string }[] = [];
  const initialise = async (args: { reference: string; amountCents: number; email: string }) => {
    calls.push(args);
    return { authorizationUrl: `https://checkout.test/${args.reference}` };
  };
  return { calls, initialise };
}

const paymentCount = async (bookingId: string) =>
  (await one<CountRow>(sql`SELECT count(*)::int AS n FROM payments WHERE booking_id=${bookingId}`)).n;
const paymentFor = (bookingId: string) =>
  one<PaymentRow>(sql`SELECT reference, amount_cents, status FROM payments WHERE booking_id=${bookingId}`);

beforeEach(async () => {
  await db.execute(sql`DELETE FROM payouts`);
  await db.execute(sql`DELETE FROM payments`);
  await db.execute(sql`DELETE FROM bookings`);
  await db.execute(sql`DELETE FROM properties`);
  await db.execute(sql`DELETE FROM hosts`);
  await db.execute(sql`INSERT INTO hosts (id,name,email) VALUES ('h1','Host','h@x.co.za')`);
  await db.execute(sql`
    INSERT INTO properties (id,host_id,name,suburb,base_rate_cents,cleaning_fee_cents,max_guests)
    VALUES ('p1','h1','Cottage','Ballito',85000,35000,4)`);
});

describe("createPayment", () => {
  it("records a pending payment for the booking's own total and returns the checkout URL", async () => {
    const hold = await createHold({ ...stay, guest });
    const paystack = fakePaystack();
    const r = await createPayment(hold.bookingId, { initialise: paystack.initialise });

    expect(r.amountCents).toBe(375000);
    expect(r.authorizationUrl).toBe(`https://checkout.test/${r.reference}`);
    expect(r.reference).toMatch(/^xbnb_[0-9a-f-]{36}$/);
    expect(await paymentFor(hold.bookingId)).toEqual({
      reference: r.reference, amount_cents: 375000, status: "pending",
    });
    expect(paystack.calls).toEqual([{ reference: r.reference, amountCents: 375000, email: "t@x.co.za" }]);
  });

  it("takes the amount from the database, never from the caller", async () => {
    const hold = await createHold({ ...stay, guest });
    // Change what the booking costs behind the caller's back: the payment must follow the database.
    await db.execute(sql`
      UPDATE bookings SET nightly_cents=1000, fees_cents=0, total_cents=1000 WHERE id=${hold.bookingId}`);
    const paystack = fakePaystack();
    // Stray extra arguments carrying an amount are ignored: createPayment has no amount parameter.
    const sneaky = createPayment as unknown as (
      id: string, deps: unknown, amountCents: number,
    ) => ReturnType<typeof createPayment>;
    const r = await sneaky(hold.bookingId, { initialise: paystack.initialise, amountCents: 1 }, 1);

    expect(r.amountCents).toBe(1000);
    expect(paystack.calls[0]?.amountCents).toBe(1000);
    expect((await paymentFor(hold.bookingId)).amount_cents).toBe(1000);
  });

  it.each(["expired", "cancelled", "confirmed"])("refuses a %s booking and writes no payment", async (status) => {
    const hold = await createHold({ ...stay, guest });
    await db.execute(sql`UPDATE bookings SET status=${status}, held_until=NULL WHERE id=${hold.bookingId}`);
    const paystack = fakePaystack();
    await expect(createPayment(hold.bookingId, { initialise: paystack.initialise }))
      .rejects.toThrow(BookingNotHeldError);
    expect(await paymentCount(hold.bookingId)).toBe(0);
    expect(paystack.calls).toHaveLength(0);
  });

  it("refuses an unknown booking", async () => {
    await expect(createPayment("nope", { initialise: fakePaystack().initialise }))
      .rejects.toThrow(BookingNotFoundError);
  });

  it("refuses a second payment for the same booking", async () => {
    const hold = await createHold({ ...stay, guest });
    const paystack = fakePaystack();
    await createPayment(hold.bookingId, { initialise: paystack.initialise });
    await expect(createPayment(hold.bookingId, { initialise: paystack.initialise }))
      .rejects.toThrow(PaymentAlreadyExistsError);
    expect(await paymentCount(hold.bookingId)).toBe(1);
    expect(paystack.calls).toHaveLength(1);
  });

  it("lets only one of two concurrent calls through", async () => {
    const hold = await createHold({ ...stay, guest });
    const paystack = fakePaystack();
    const results = await Promise.allSettled([
      createPayment(hold.bookingId, { initialise: paystack.initialise }),
      createPayment(hold.bookingId, { initialise: paystack.initialise }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await paymentCount(hold.bookingId)).toBe(1);
  });

  it("leaves a pending payment behind when Paystack fails, and propagates the error", async () => {
    const hold = await createHold({ ...stay, guest });
    const failing = async (): Promise<{ authorizationUrl: string }> => {
      throw new Error("Paystack 503");
    };
    await expect(createPayment(hold.bookingId, { initialise: failing })).rejects.toThrow(/Paystack 503/);
    const row = await paymentFor(hold.bookingId);
    expect(row.status).toBe("pending");
    expect(row.amount_cents).toBe(375000);
  });
});

describe("createPayment on a hold that is running out", () => {
  it.each([
    ["already past", "now() - interval '1 minute'"],
    ["a minute away", "now() + interval '1 minute'"],
  ])("refuses a hold that is %s and writes nothing", async (_label, expr) => {
    const hold = await createHold({ ...stay, guest });
    await db.execute(sql.raw(`UPDATE bookings SET held_until = ${expr} WHERE id = '${hold.bookingId}'`));
    const paystack = fakePaystack();
    await expect(createPayment(hold.bookingId, { initialise: paystack.initialise }))
      .rejects.toThrow(BookingNotHeldError);
    expect(await paymentCount(hold.bookingId)).toBe(0);
    expect(paystack.calls).toHaveLength(0);
  });

  it("accepts a hold with comfortably more than the margin left", async () => {
    const hold = await createHold({ ...stay, guest });
    await db.execute(sql`UPDATE bookings SET held_until = now() + interval '5 minutes' WHERE id = ${hold.bookingId}`);
    await expect(createPayment(hold.bookingId, { initialise: fakePaystack().initialise })).resolves.toBeTruthy();
  });
});
