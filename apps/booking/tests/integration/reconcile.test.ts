import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { db, sql } from "../../src/db/client";
import { PAYOUT_WINDOW_DAYS } from "../../src/domain/payout";
import { reconcileStaleHolds } from "../../src/jobs/reconcile";

type StatusRow = { status: string };
type NetRow = { net_cents: number };
type CountRow = { n: number };

async function one<T>(query: ReturnType<typeof sql>): Promise<T> {
  const row = (await db.execute(query) as unknown as T[])[0];
  if (row === undefined) throw new Error("expected a row, got none");
  return row;
}

const bookingStatus = async (id: string) =>
  (await one<StatusRow>(sql`SELECT status FROM bookings WHERE id=${id}`)).status;
const paymentStatus = async (id: string) =>
  (await one<StatusRow>(sql`SELECT status FROM payments WHERE id=${id}`)).status;
const payoutCount = async (bookingId: string) =>
  (await one<CountRow>(sql`SELECT count(*)::int AS n FROM payouts WHERE booking_id=${bookingId}`)).n;

/** A second stale booking on different dates, so it cannot collide with b1. */
async function addSecondBooking(): Promise<void> {
  await db.execute(sql`
    INSERT INTO bookings (id,property_id,guest_name,guest_email,guest_phone,
                          check_in,check_out,guests,nightly_cents,total_cents,status,held_until,created_at)
    VALUES ('b2','p1','G2','g2@x.co.za','0821234567','2026-12-02','2026-12-06',2,375000,375000,
            'held', now() - interval '10 minutes', now() - interval '25 minutes')`);
  await db.execute(sql`
    INSERT INTO payments (id,booking_id,reference,amount_cents,status)
    VALUES ('pay2','b2','ref_2',375000,'pending')`);
}

beforeEach(async () => {
  await db.execute(sql`DELETE FROM payouts`);
  await db.execute(sql`DELETE FROM payments`);
  await db.execute(sql`DELETE FROM bookings`);
  await db.execute(sql`DELETE FROM properties`);
  await db.execute(sql`DELETE FROM hosts`);
  await db.execute(sql`INSERT INTO hosts (id,name,email) VALUES ('h1','Host','h@x.co.za')`);
  await db.execute(sql`
    INSERT INTO properties (id,host_id,name,suburb,base_rate_cents,max_guests)
    VALUES ('p1','h1','Cottage','Ballito',85000,4)`);
  // a hold that is 25 minutes old: webhook should have arrived and did not
  await db.execute(sql`
    INSERT INTO bookings (id,property_id,guest_name,guest_email,guest_phone,
                          check_in,check_out,guests,nightly_cents,total_cents,status,held_until,created_at)
    VALUES ('b1','p1','G','g@x.co.za','0821234567','2026-11-02','2026-11-06',2,375000,375000,
            'held', now() - interval '10 minutes', now() - interval '25 minutes')`);
  await db.execute(sql`
    INSERT INTO payments (id,booking_id,reference,amount_cents,status)
    VALUES ('pay1','b1','ref_1',375000,'pending')`);
});

describe("reconciliation", () => {
  it("confirms a stale hold whose money actually landed", async () => {
    const fetch = async () => ({ status: "success", amountCents: 375000 });
    const n = await reconcileStaleHolds({ fetch });
    expect(n).toBe(1);
    expect(await bookingStatus("b1")).toBe("confirmed");
    const p = await one<NetRow>(sql`SELECT net_cents FROM payouts WHERE booking_id='b1'`);
    expect(p.net_cents).toBe(330000);
  });

  it("leaves a hold alone when the money did not land", async () => {
    const fetch = async () => ({ status: "abandoned", amountCents: 0 });
    const n = await reconcileStaleHolds({ fetch });
    expect(n).toBe(0);
    expect(await bookingStatus("b1")).toBe("held");
  });

  it("does not confirm when Paystack reports a different amount", async () => {
    const fetch = async () => ({ status: "success", amountCents: 100 });
    const n = await reconcileStaleHolds({ fetch });
    expect(n).toBe(0);
    expect(await bookingStatus("b1")).toBe("held");
  });

  it("records the payment but not the booking when the sweeper already expired it", async () => {
    await db.execute(sql`UPDATE bookings SET status='expired', held_until=NULL WHERE id='b1'`);
    const fetch = async () => ({ status: "success", amountCents: 375000 });
    const n = await reconcileStaleHolds({ fetch });
    expect(n).toBe(0);
    expect(await paymentStatus("pay1")).toBe("paid");
    expect(await bookingStatus("b1")).toBe("expired");
    expect(await payoutCount("b1")).toBe(0);
  });

  it("skips a payment that is already paid", async () => {
    await db.execute(sql`UPDATE payments SET status='paid', paid_at=now() WHERE id='pay1'`);
    let asked = 0;
    const fetch = async () => {
      asked += 1;
      return { status: "success", amountCents: 375000 };
    };
    const n = await reconcileStaleHolds({ fetch });
    expect(n).toBe(0);
    expect(asked).toBe(0);
    expect(await bookingStatus("b1")).toBe("held");
    expect(await payoutCount("b1")).toBe(0);
  });

  it("confirms only the booking whose money landed among several", async () => {
    await addSecondBooking();
    const fetch = async (ref: string) =>
      ref === "ref_2"
        ? { status: "success", amountCents: 375000 }
        : { status: "abandoned", amountCents: 0 };
    const n = await reconcileStaleHolds({ fetch });
    expect(n).toBe(1);
    expect(await bookingStatus("b1")).toBe("held");
    expect(await bookingStatus("b2")).toBe("confirmed");
    expect(await payoutCount("b1")).toBe(0);
    expect(await payoutCount("b2")).toBe(1);
  });

  it("still reconciles the others when one Paystack lookup rejects", async () => {
    await addSecondBooking();
    const fetch = async (ref: string) => {
      if (ref === "ref_1") throw new Error("Paystack unreachable");
      return { status: "success", amountCents: 375000 };
    };
    const n = await reconcileStaleHolds({ fetch });
    expect(n).toBe(1);
    expect(await bookingStatus("b1")).toBe("held");
    expect(await paymentStatus("pay1")).toBe("pending");
    expect(await bookingStatus("b2")).toBe("confirmed");
    expect(await payoutCount("b2")).toBe(1);
  });

  it("does not ask Paystack about a booking younger than the cutoff", async () => {
    await db.execute(sql`UPDATE bookings SET created_at = now() - interval '2 minutes' WHERE id='b1'`);
    let asked = 0;
    const fetch = async () => {
      asked += 1;
      return { status: "success", amountCents: 375000 };
    };
    const n = await reconcileStaleHolds({ fetch });
    expect(n).toBe(0);
    expect(asked).toBe(0);
    expect(await bookingStatus("b1")).toBe("held");
  });

  it("commits each booking on its own, so a database failure keeps the others' work", async () => {
    await addSecondBooking();
    // b2 is older, so it is processed first; b1 then fails at the payout insert.
    // The run still reports the failure, after the loop.
    await db.execute(sql`UPDATE bookings SET created_at = now() - interval '40 minutes' WHERE id='b2'`);
    await db.execute(sql`
      CREATE FUNCTION fail_b1_payout() RETURNS trigger LANGUAGE plpgsql AS
      $$ BEGIN
           IF NEW.booking_id = 'b1' THEN RAISE EXCEPTION 'payout insert refused'; END IF;
           RETURN NEW;
         END $$`);
    try {
      await db.execute(sql`
        CREATE TRIGGER fail_b1_payout BEFORE INSERT ON payouts
        FOR EACH ROW EXECUTE FUNCTION fail_b1_payout()`);
      const fetch = async () => ({ status: "success", amountCents: 375000 });
      await expect(reconcileStaleHolds({ fetch })).rejects.toThrow(/1 confirmed, 1 failed/);

      expect(await bookingStatus("b2")).toBe("confirmed");
      expect(await payoutCount("b2")).toBe(1);
      expect(await bookingStatus("b1")).toBe("held");
      expect(await paymentStatus("pay1")).toBe("pending");
      expect(await payoutCount("b1")).toBe(0);
    } finally {
      await db.execute(sql`DROP TRIGGER IF EXISTS fail_b1_payout ON payouts`);
      await db.execute(sql`DROP FUNCTION IF EXISTS fail_b1_payout()`);
    }
  });

  it("does not let one failing booking block the ones behind it", async () => {
    await addSecondBooking();
    // b1 is older and fails; b2 sorts after it and must still be reconciled.
    await db.execute(sql`
      CREATE FUNCTION fail_b1_payout() RETURNS trigger LANGUAGE plpgsql AS
      $$ BEGIN
           IF NEW.booking_id = 'b1' THEN RAISE EXCEPTION 'payout insert refused'; END IF;
           RETURN NEW;
         END $$`);
    try {
      await db.execute(sql`
        CREATE TRIGGER fail_b1_payout BEFORE INSERT ON payouts
        FOR EACH ROW EXECUTE FUNCTION fail_b1_payout()`);
      const fetch = async () => ({ status: "success", amountCents: 375000 });
      await expect(reconcileStaleHolds({ fetch })).rejects.toThrow(/1 failed/);
      expect(await bookingStatus("b2")).toBe("confirmed");
      expect(await bookingStatus("b1")).toBe("held");
    } finally {
      await db.execute(sql`DROP TRIGGER IF EXISTS fail_b1_payout ON payouts`);
      await db.execute(sql`DROP FUNCTION IF EXISTS fail_b1_payout()`);
    }
  });

  it("fails the run when PAYSTACK_SECRET_KEY is missing", async () => {
    const saved = process.env.PAYSTACK_SECRET_KEY;
    delete process.env.PAYSTACK_SECRET_KEY;
    try {
      await expect(reconcileStaleHolds()).rejects.toThrow(/PAYSTACK_SECRET_KEY/);
    } finally {
      if (saved !== undefined) process.env.PAYSTACK_SECRET_KEY = saved;
    }
    expect(await bookingStatus("b1")).toBe("held");
  });
});

describe("reconciliation: payment against its own booking", () => {
  const quiet = () => vi.spyOn(console, "error").mockImplementation(() => {});
  afterEach(() => vi.restoreAllMocks());

  it("settles a payment below the booking total to needs_review without confirming or throwing", async () => {
    const spy = quiet();
    await db.execute(sql`UPDATE payments SET amount_cents=100 WHERE id='pay1'`);
    const fetch = async () => ({ status: "success", amountCents: 100 });
    await expect(reconcileStaleHolds({ fetch })).resolves.toBe(0);

    expect(await bookingStatus("b1")).toBe("held");
    expect(await paymentStatus("pay1")).toBe("needs_review");
    expect(await payoutCount("b1")).toBe(0);
    expect(spy.mock.calls.flat().join(" ")).toMatch(/NEEDS REVIEW ref_1/);
  });

  it("does not ask Paystack about that row again, and does not throw, on the second run", async () => {
    quiet();
    await db.execute(sql`UPDATE payments SET amount_cents=100 WHERE id='pay1'`);
    let asked = 0;
    const fetch = async () => {
      asked += 1;
      return { status: "success", amountCents: 100 };
    };
    await reconcileStaleHolds({ fetch });
    expect(asked).toBe(1);

    asked = 0;
    await expect(reconcileStaleHolds({ fetch })).resolves.toBe(0);
    expect(asked).toBe(0);
    expect(await paymentStatus("pay1")).toBe("needs_review");
  });

  it("settles a Paystack amount that differs from the payment row to needs_review, and drops it from the next run", async () => {
    quiet();
    let asked = 0;
    const fetch = async () => {
      asked += 1;
      return { status: "success", amountCents: 100 };
    };
    await expect(reconcileStaleHolds({ fetch })).resolves.toBe(0);
    expect(await paymentStatus("pay1")).toBe("needs_review");
    expect(await bookingStatus("b1")).toBe("held");

    asked = 0;
    await reconcileStaleHolds({ fetch });
    expect(asked).toBe(0);
  });

  it("still throws for a genuine failure alongside a mismatch, and the message tells them apart", async () => {
    quiet();
    await addSecondBooking();
    await db.execute(sql`UPDATE payments SET amount_cents=100 WHERE id='pay1'`);
    await db.execute(sql`
      CREATE FUNCTION fail_b2_payout() RETURNS trigger LANGUAGE plpgsql AS
      $$ BEGIN
           IF NEW.booking_id = 'b2' THEN RAISE EXCEPTION 'payout insert refused'; END IF;
           RETURN NEW;
         END $$`);
    try {
      await db.execute(sql`
        CREATE TRIGGER fail_b2_payout BEFORE INSERT ON payouts
        FOR EACH ROW EXECUTE FUNCTION fail_b2_payout()`);
      const fetch = async (ref: string) =>
        ({ status: "success", amountCents: ref === "ref_1" ? 100 : 375000 });
      await expect(reconcileStaleHolds({ fetch })).rejects.toThrow(/0 confirmed, 1 failed, 1 needing review/);
      expect(await paymentStatus("pay1")).toBe("needs_review");
    } finally {
      await db.execute(sql`DROP TRIGGER IF EXISTS fail_b2_payout ON payouts`);
      await db.execute(sql`DROP FUNCTION IF EXISTS fail_b2_payout()`);
    }
  });
});

describe("reconciliation: only terminal statuses are written off", () => {
  const old = () => db.execute(sql`UPDATE bookings SET status='expired', held_until=NULL,
                                   created_at = now() - interval '30 hours' WHERE id='b1'`);

  it("leaves an old ongoing transaction pending and says so", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    await old();
    await reconcileStaleHolds({ fetch: async () => ({ status: "ongoing", amountCents: 0 }) });
    expect(await paymentStatus("pay1")).toBe("pending");
    expect(spy.mock.calls.flat().join(" ")).toMatch(/ref_1.*ongoing/);
    spy.mockRestore();
  });

  it("settles an old abandoned transaction to failed", async () => {
    await old();
    await reconcileStaleHolds({ fetch: async () => ({ status: "abandoned", amountCents: 0 }) });
    expect(await paymentStatus("pay1")).toBe("failed");
  });

  it("treats an unrecognised status as dead and logs it", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    await old();
    await reconcileStaleHolds({ fetch: async () => ({ status: "teleported", amountCents: 0 }) });
    expect(await paymentStatus("pay1")).toBe("failed");
    expect(spy.mock.calls.flat().join(" ")).toMatch(/unrecognised.*teleported/);
    spy.mockRestore();
  });
});

describe("reconciliation: when the host becomes payable", () => {
  it("sets due_after to check-in plus the payout window, not to check-in itself", async () => {
    const fetch = async () => ({ status: "success", amountCents: 375000 });
    await reconcileStaleHolds({ fetch });
    const p = await one<{ due: string }>(
      sql`SELECT to_char(due_after, 'YYYY-MM-DD') AS due FROM payouts WHERE booking_id='b1'`);
    const expected = new Date(Date.parse("2026-11-02T00:00:00Z") + PAYOUT_WINDOW_DAYS * 86_400_000)
      .toISOString().slice(0, 10);
    expect(p.due).toBe(expected);
    expect(PAYOUT_WINDOW_DAYS).toBeGreaterThan(0);
  });
});

describe("reconciliation: checkouts older than the sweep window", () => {
  const ageBooking = (id: string) =>
    db.execute(sql`UPDATE bookings SET status='expired', held_until=NULL,
                   created_at = now() - interval '30 hours' WHERE id=${id}`);

  it("settles an old abandoned checkout to failed, then never asks about it again", async () => {
    await ageBooking("b1");
    let asked = 0;
    const fetch = async () => {
      asked += 1;
      return { status: "abandoned", amountCents: 0 };
    };

    expect(await reconcileStaleHolds({ fetch })).toBe(0);
    expect(asked).toBe(1);
    expect(await paymentStatus("pay1")).toBe("failed");
    expect(await bookingStatus("b1")).toBe("expired");
    expect(await payoutCount("b1")).toBe(0);

    asked = 0;
    expect(await reconcileStaleHolds({ fetch })).toBe(0);
    expect(asked).toBe(0);
  });

  it("settles an old checkout Paystack does not know at all", async () => {
    await ageBooking("b1");
    const fetch = async () => null;
    await reconcileStaleHolds({ fetch });
    expect(await paymentStatus("pay1")).toBe("failed");
  });

  it("still confirms an old checkout whose money did land", async () => {
    await db.execute(sql`UPDATE bookings SET created_at = now() - interval '30 hours' WHERE id='b1'`);
    const fetch = async () => ({ status: "success", amountCents: 375000 });
    expect(await reconcileStaleHolds({ fetch })).toBe(1);
    expect(await paymentStatus("pay1")).toBe("paid");
    expect(await bookingStatus("b1")).toBe("confirmed");
    expect(await payoutCount("b1")).toBe(1);
  });

  it("leaves an old checkout pending when the lookup fails, so the next run tries again", async () => {
    await ageBooking("b1");
    const fetch = async () => { throw new Error("Paystack unreachable"); };
    await reconcileStaleHolds({ fetch });
    expect(await paymentStatus("pay1")).toBe("pending");
  });

  it("does not settle a recent checkout whose money did not land", async () => {
    const fetch = async () => ({ status: "abandoned", amountCents: 0 });
    await reconcileStaleHolds({ fetch });
    expect(await paymentStatus("pay1")).toBe("pending");
  });
});
