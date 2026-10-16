import { describe, it, expect, beforeEach } from "vitest";
import { db, sql } from "../../src/db/client";

async function seed() {
  await db.execute(sql`DELETE FROM payouts`);
  await db.execute(sql`DELETE FROM payments`);
  await db.execute(sql`DELETE FROM bookings`);
  await db.execute(sql`DELETE FROM properties`);
  await db.execute(sql`DELETE FROM hosts`);
  await db.execute(sql`INSERT INTO hosts (id, name, email) VALUES ('h1','Host','h@x.co.za')`);
  await db.execute(sql`
    INSERT INTO properties (id, host_id, name, suburb, base_rate_cents, max_guests)
    VALUES ('p1','h1','Cottage','Ballito',85000,4)`);
}

async function book(id: string, checkIn: string, checkOut: string, status = "confirmed") {
  await db.execute(sql`
    INSERT INTO bookings (id, property_id, guest_name, guest_email, guest_phone,
                          check_in, check_out, guests, nightly_cents, total_cents, status, held_until)
    VALUES (${id},'p1','G','g@x.co.za','0821234567',
            ${checkIn}::date, ${checkOut}::date, 2, 340000, 340000, ${status}, now() + interval '10 minutes')`);
}

describe("overlap constraint", () => {
  beforeEach(seed);

  it("refuses a second booking over the same nights", async () => {
    await book("b1", "2026-12-01", "2026-12-05");
    await expect(book("b2", "2026-12-03", "2026-12-07")).rejects.toThrow();
  });

  // Review Focus 1: the turnover case. If this fails, every changeover day
  // loses a night of revenue and nobody notices for months.
  it("allows a booking starting the day another ends", async () => {
    await book("b1", "2026-12-01", "2026-12-05");
    await expect(book("b2", "2026-12-05", "2026-12-09")).resolves.not.toThrow();
  });

  it("ignores cancelled bookings when checking overlap", async () => {
    await book("b1", "2026-12-01", "2026-12-05", "cancelled");
    await expect(book("b2", "2026-12-01", "2026-12-05")).resolves.not.toThrow();
  });

  it("blocks against a live hold", async () => {
    await book("b1", "2026-12-01", "2026-12-05", "held");
    await expect(book("b2", "2026-12-02", "2026-12-04")).rejects.toThrow();
  });
});
