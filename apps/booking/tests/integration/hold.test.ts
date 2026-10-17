import { describe, it, expect, beforeEach } from "vitest";
import { db, sql } from "../../src/db/client";
import { createHold, DatesTakenError, GuestDetailsError } from "../../src/domain/booking";
import { StayError } from "../../src/domain/dates";
import { expireStaleHolds } from "../../src/jobs/expire-holds";
import { sqlState } from "../../src/db/errors";
import { daysFromToday } from "../future";

const guest = { name: "Thandi", email: "t@x.co.za", phone: "0821234567" };
const stay = { propertyId: "p1", checkIn: daysFromToday(30), checkOut: daysFromToday(34), guests: 2 };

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

describe("holds", () => {
  it("creates a hold and returns the server's total", async () => {
    const r = await createHold({ ...stay, guest });
    expect(r.totalCents).toBe(375000);
    expect(r.heldUntil.getTime()).toBeGreaterThan(Date.now());
  });

  it("refuses dates already held by someone else", async () => {
    await createHold({ ...stay, guest });
    await expect(
      createHold({ ...stay, checkIn: daysFromToday(31), checkOut: daysFromToday(33), guest }),
    ).rejects.toThrow(DatesTakenError);
  });

  // Review Focus 5: if this does not work, a weekend is blocked forever.
  it("frees the dates once the hold expires", async () => {
    await createHold({ ...stay, guest });
    const future = new Date(Date.now() + 16 * 60 * 1000);

    const swept = await expireStaleHolds(future);
    expect(swept).toBe(1);

    await expect(createHold({ ...stay, guest })).resolves.toBeTruthy();
  });

  it("does not sweep a hold that is still within its window", async () => {
    await createHold({ ...stay, guest });
    const swept = await expireStaleHolds(new Date(Date.now() + 5 * 60 * 1000));
    expect(swept).toBe(0);
  });

  it("does not expire a confirmed booking", async () => {
    const r = await createHold({ ...stay, guest });
    await db.execute(sql`UPDATE bookings SET status='confirmed', held_until=NULL WHERE id=${r.bookingId}`);
    const swept = await expireStaleHolds(new Date(Date.now() + 60 * 60 * 1000));
    expect(swept).toBe(0);
  });
});

describe("lapsed holds", () => {
  const lapse = (bookingId: string) =>
    db.execute(sql`UPDATE bookings SET held_until = now() - interval '1 minute' WHERE id = ${bookingId}`);
  const statusOf = async (bookingId: string) =>
    ((await db.execute(sql`SELECT status, held_until FROM bookings WHERE id = ${bookingId}`)) as unknown as
      { status: string; held_until: Date | null }[])[0];

  // Search shows a lapsed hold's dates as free; createHold must agree rather
  // than refuse them until the sweeper next runs.
  it("accepts a new hold over dates whose only hold has lapsed", async () => {
    const first = await createHold({ ...stay, guest });
    await lapse(first.bookingId);
    await expect(createHold({ ...stay, guest })).resolves.toBeTruthy();
  });

  it("leaves the lapsed hold as an expired row rather than deleting it", async () => {
    const first = await createHold({ ...stay, guest });
    await lapse(first.bookingId);
    await createHold({ ...stay, guest });
    expect(await statusOf(first.bookingId)).toMatchObject({ status: "expired", held_until: null });
  });

  it("still refuses dates under a live hold, and leaves that hold alone", async () => {
    const live = await createHold({ ...stay, guest });
    await expect(createHold({ ...stay, guest })).rejects.toThrow(DatesTakenError);
    expect((await statusOf(live.bookingId))?.status).toBe("held");
  });

  it("does not clear a lapsed hold when the new booking then fails", async () => {
    const lapsed = await createHold({ ...stay, checkIn: daysFromToday(30), checkOut: daysFromToday(32), guest });
    const live = await createHold({ ...stay, checkIn: daysFromToday(33), checkOut: daysFromToday(35), guest });
    await lapse(lapsed.bookingId);
    // Overlaps the live hold, so the INSERT fails and the whole transaction rolls back.
    await expect(
      createHold({ ...stay, checkIn: daysFromToday(31), checkOut: daysFromToday(34), guest }),
    ).rejects.toThrow(DatesTakenError);
    expect((await statusOf(lapsed.bookingId))?.status).toBe("held");
    expect((await statusOf(live.bookingId))?.status).toBe("held");
  });
});

describe("guest details", () => {
  it("rejects a blank name", async () => {
    await expect(createHold({ ...stay, guest: { ...guest, name: "   " } })).rejects.toThrow(GuestDetailsError);
  });

  it("rejects an email with no @", async () => {
    await expect(createHold({ ...stay, guest: { ...guest, email: "t.x.co.za" } })).rejects.toThrow(GuestDetailsError);
  });

  it("rejects an email with nothing before or after the @", async () => {
    await expect(createHold({ ...stay, guest: { ...guest, email: "@x.co.za" } })).rejects.toThrow(GuestDetailsError);
    await expect(createHold({ ...stay, guest: { ...guest, email: "t@" } })).rejects.toThrow(GuestDetailsError);
  });

  it("rejects a blank phone", async () => {
    await expect(createHold({ ...stay, guest: { ...guest, phone: " " } })).rejects.toThrow(GuestDetailsError);
  });

  it("does not leave a booking behind when details are rejected", async () => {
    await createHold({ ...stay, guest: { ...guest, name: "" } }).catch(() => undefined);
    const rows = (await db.execute(sql`SELECT count(*)::int AS n FROM bookings`)) as unknown as { n: number }[];
    expect(rows[0]?.n).toBe(0);
  });
});

describe("booking figures", () => {
  it("refuses a booking whose nightly and fees do not add up to its total", async () => {
    const err = await db.execute(sql`
      INSERT INTO bookings (id,property_id,guest_name,guest_email,guest_phone,
                            check_in,check_out,guests,nightly_cents,fees_cents,total_cents,status,held_until)
      VALUES ('bx','p1','G','g@x.co.za','0821234567','2026-11-02','2026-11-06',2,100,0,375000,'held',now()+interval '10 minutes')`)
      .then(() => undefined, (e: unknown) => e);
    expect(sqlState(err)).toBe("23514"); // check_violation
  });
});

describe("holds in the past", () => {
  it("refuses a stay that has already started and writes nothing", async () => {
    await expect(
      createHold({ ...stay, checkIn: "2020-01-01", checkOut: "2020-01-05", guest }),
    ).rejects.toThrow(StayError);
    const rows = (await db.execute(sql`SELECT count(*)::int AS n FROM bookings`)) as unknown as { n: number }[];
    expect(rows[0]?.n).toBe(0);
  });
});

describe("holds that could never be released", () => {
  it("refuses a held booking with no held_until, which the sweeper could never expire", async () => {
    const err = await db.execute(sql`
      INSERT INTO bookings (id,property_id,guest_name,guest_email,guest_phone,
                            check_in,check_out,guests,nightly_cents,total_cents,status,held_until)
      VALUES ('bn','p1','G','g@x.co.za','0821234567','2026-11-02','2026-11-06',2,375000,375000,'held',NULL)`)
      .then(() => undefined, (e: unknown) => e);
    expect(sqlState(err)).toBe("23514"); // check_violation
  });
});
