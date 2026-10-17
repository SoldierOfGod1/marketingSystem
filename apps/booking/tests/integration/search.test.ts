// tests/integration/search.test.ts
import { describe, it, expect, beforeEach } from "vitest";
import { db, sql } from "../../src/db/client";
import { searchProperties, SearchFilterError, DEFAULT_SEARCH_LIMIT, MAX_SEARCH_OFFSET } from "../../src/domain/search";
import { StayError } from "../../src/domain/dates";
import { RESILIENCE_FRESHNESS_DAYS } from "../../src/domain/resilience";
import { resolveResilience } from "../../src/domain/claims";

const ids = async (p: Promise<{ propertyId: string }[]>) => (await p).map((h) => h.propertyId).sort();

beforeEach(async () => {
  await db.execute(sql`DELETE FROM property_evidence`);
  await db.execute(sql`DELETE FROM payouts`);
  await db.execute(sql`DELETE FROM payments`);
  await db.execute(sql`DELETE FROM bookings`);
  await db.execute(sql`DELETE FROM properties`);
  await db.execute(sql`DELETE FROM hosts`);
  await db.execute(sql`INSERT INTO hosts (id,name,email) VALUES ('h1','Host','h@x.co.za')`);

  // verified whole-property inverter, router on backup
  await db.execute(sql`
    INSERT INTO properties (id,host_id,name,suburb,base_rate_cents,max_guests,
                            backup_power_kind,backup_power_scope,fibre_down_mbps,router_on_backup)
    VALUES ('verified','h1','Solar Cottage','Ballito',85000,4,'solar','whole_property',200,true)`);
  await db.execute(sql`
    INSERT INTO property_evidence (id,property_id,claim,file_key,status,reviewed_at)
    VALUES ('v1','verified','backup_power_scope','k','approved', now() - interval '5 days'),
           ('v2','verified','router_on_backup','k','approved', now() - interval '5 days')`);

  // claims the same thing, no evidence
  await db.execute(sql`
    INSERT INTO properties (id,host_id,name,suburb,base_rate_cents,max_guests,
                            backup_power_kind,backup_power_scope,router_on_backup)
    VALUES ('claimed','h1','Claimed Cottage','Ballito',80000,4,'inverter','whole_property',true)`);

  // says nothing about power at all
  await db.execute(sql`
    INSERT INTO properties (id,host_id,name,suburb,base_rate_cents,max_guests)
    VALUES ('silent','h1','Plain Cottage','Ballito',70000,4)`);
});

describe("searchProperties", () => {
  it("returns everything when nothing is filtered", async () => {
    expect(await ids(searchProperties({}))).toEqual(["claimed", "silent", "verified"]);
  });

  it("filters on suburb and guest count", async () => {
    expect(await ids(searchProperties({ suburb: "Ballito", guests: 4 }))).toHaveLength(3);
    expect(await ids(searchProperties({ guests: 9 }))).toEqual([]);
  });

  it("includes whole_property when the minimum is essentials", async () => {
    expect(await ids(searchProperties({ minBackupScope: "essentials" })))
      .toEqual(["claimed", "verified"]);
  });

  it("excludes a property that never stated its scope", async () => {
    const hits = await ids(searchProperties({ minBackupScope: "none" }));
    expect(hits).toEqual(["claimed", "verified"]);
  });

  // Review Focus 4: the whole point. Without this, the honest host who did the
  // work ranks level with the one who only ticked a box.
  it("verifiedOnly keeps the verified property and drops the merely claimed one", async () => {
    expect(await ids(searchProperties({ minBackupScope: "whole_property", verifiedOnly: true })))
      .toEqual(["verified"]);
  });

  it("verifiedOnly also drops a property that said nothing", async () => {
    const hits = await ids(searchProperties({ routerOnBackup: true, verifiedOnly: true }));
    expect(hits).toEqual(["verified"]);
    expect(hits).not.toContain("silent");
  });

  it("verifiedOnly ignores an approval that has gone stale", async () => {
    await db.execute(sql`
      UPDATE property_evidence SET reviewed_at = now() - (${RESILIENCE_FRESHNESS_DAYS + 1} || ' days')::interval
       WHERE property_id='verified'`);
    expect(await ids(searchProperties({ minBackupScope: "whole_property", verifiedOnly: true })))
      .toEqual([]);
  });

  it("filters on a minimum fibre speed", async () => {
    expect(await ids(searchProperties({ minFibreMbps: 100 }))).toEqual(["verified"]);
    expect(await ids(searchProperties({ minFibreMbps: 500 }))).toEqual([]);
  });

  it("treats a false security claim as not matching a request for true", async () => {
    await db.execute(sql`UPDATE properties SET security_gated=false WHERE id='claimed'`);
    await db.execute(sql`UPDATE properties SET security_gated=true WHERE id='verified'`);
    expect(await ids(searchProperties({ securityGated: true }))).toEqual(["verified"]);
  });

  it("excludes a property already booked for those dates", async () => {
    await db.execute(sql`
      INSERT INTO bookings (id,property_id,guest_name,guest_email,guest_phone,
                            check_in,check_out,guests,nightly_cents,total_cents,status)
      VALUES ('b1','verified','G','g@x.co.za','0821234567','2027-03-02','2027-03-06',2,340000,340000,'confirmed')`);
    const hits = await ids(searchProperties({ checkIn: "2027-03-03", checkOut: "2027-03-05" }));
    expect(hits).not.toContain("verified");
    expect(hits).toContain("claimed");
  });

  it("does not exclude a property whose booking merely abuts the stay", async () => {
    await db.execute(sql`
      INSERT INTO bookings (id,property_id,guest_name,guest_email,guest_phone,
                            check_in,check_out,guests,nightly_cents,total_cents,status)
      VALUES ('b2','verified','G','g@x.co.za','0821234567','2027-03-02','2027-03-06',2,340000,340000,'confirmed')`);
    expect(await ids(searchProperties({ checkIn: "2027-03-06", checkOut: "2027-03-08" })))
      .toContain("verified");
  });

  it("ignores a cancelled booking when deciding availability", async () => {
    await db.execute(sql`
      INSERT INTO bookings (id,property_id,guest_name,guest_email,guest_phone,
                            check_in,check_out,guests,nightly_cents,total_cents,status)
      VALUES ('b3','verified','G','g@x.co.za','0821234567','2027-03-02','2027-03-06',2,340000,340000,'cancelled')`);
    expect(await ids(searchProperties({ checkIn: "2027-03-03", checkOut: "2027-03-05" })))
      .toContain("verified");
  });

  it("refuses a stay that is not a real range", async () => {
    await expect(searchProperties({ checkIn: "2027-03-05", checkOut: "2027-03-05" })).rejects.toThrow();
  });

  // A form that posts checkIn with an empty checkOut is the ordinary case.
  it.each([
    ["checkIn only", { checkIn: "2027-03-03" }],
    ["checkOut only", { checkOut: "2027-03-05" }],
  ] as const)("refuses %s rather than ignoring the dates", async (_label, filters) => {
    const err = await searchProperties(filters).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(StayError);
    expect((err as Error).message).toMatch(/checkIn/);
    expect((err as Error).message).toMatch(/checkOut/);
  });

  it("accepts both dates together", async () => {
    expect(await ids(searchProperties({ checkIn: "2027-03-03", checkOut: "2027-03-05" })))
      .toEqual(["claimed", "silent", "verified"]);
  });

  it("excludes an inactive property", async () => {
    await db.execute(sql`UPDATE properties SET active=false WHERE id='claimed'`);
    expect(await ids(searchProperties({}))).toEqual(["silent", "verified"]);
  });

  // An approval is for one claim. Without this, one inverter photograph would
  // make the host look verified for fibre and every security feature.
  it("verifiedOnly requires an approval for that same claim, not any claim", async () => {
    expect(await ids(searchProperties({ minFibreMbps: 100, verifiedOnly: true }))).toEqual([]);
  });

  it("verifiedOnly returns the property once that claim is approved", async () => {
    await db.execute(sql`
      INSERT INTO property_evidence (id,property_id,claim,file_key,status,reviewed_at)
      VALUES ('v3','verified','fibre_down_mbps','k','approved', now() - interval '5 days')`);
    expect(await ids(searchProperties({ minFibreMbps: 100, verifiedOnly: true })))
      .toEqual(["verified"]);
  });

  // The field-to-column pairing is an unchecked tuple list; set exactly one
  // column on one property so a mis-pairing finds nothing, or the wrong thing.
  it.each([
    ["securityArmedResponse", "security_armed_response"],
    ["securityElectricFence", "security_electric_fence"],
    ["securityGated", "security_gated"],
    ["securitySecureParking", "security_secure_parking"],
    ["routerOnBackup", "router_on_backup"],
  ] as const)("%s filters on %s and no other column", async (field, column) => {
    await db.execute(sql`UPDATE properties SET router_on_backup=NULL`);
    await db.execute(sql`UPDATE properties SET ${sql.raw(column)}=true WHERE id='silent'`);
    expect(await ids(searchProperties({ [field]: true }))).toEqual(["silent"]);
  });
});

describe("searchProperties resilience states", () => {
  const byId = async () => new Map((await searchProperties({})).map((h) => [h.propertyId, h]));

  // The point of returning states at all: a results page cannot tell these
  // three cottages apart from the filter it searched with.
  it("resolves verified, claimed and absent for the three fixtures", async () => {
    const hits = await byId();
    expect(hits.get("verified")?.resilience.backupPowerScope)
      .toEqual({ state: "verified", value: "whole_property" });
    expect(hits.get("claimed")?.resilience.backupPowerScope)
      .toEqual({ state: "claimed", value: "whole_property" });
    expect(hits.get("silent")?.resilience.backupPowerScope)
      .toEqual({ state: "absent", value: null });
  });

  it("resolves a claim per approval, not per property", async () => {
    const verified = (await byId()).get("verified");
    expect(verified?.resilience.routerOnBackup.state).toBe("verified");
    expect(verified?.resilience.fibreDownMbps).toEqual({ state: "claimed", value: 200 });
    expect(verified?.resilience.securityGated.state).toBe("absent");
  });

  it("reports a stale approval as claimed", async () => {
    await db.execute(sql`
      UPDATE property_evidence SET reviewed_at = now() - (${RESILIENCE_FRESHNESS_DAYS + 1} || ' days')::interval
       WHERE property_id='verified'`);
    expect((await byId()).get("verified")?.resilience.backupPowerScope.state).toBe("claimed");
  });

  // Stops the search path and the single-property path drifting apart.
  it("matches resolveResilience for every property", async () => {
    const now = new Date();
    for (const hit of await searchProperties({}, now)) {
      expect(hit.resilience).toEqual(await resolveResilience(hit.propertyId, now));
    }
  });
});

describe("searchProperties paging, suburb and holds", () => {
  it("matches a suburb regardless of case and surrounding space", async () => {
    expect(await ids(searchProperties({ suburb: "ballito" }))).toHaveLength(3);
    expect(await ids(searchProperties({ suburb: "  BALLITO " }))).toHaveLength(3);
    expect(await ids(searchProperties({ suburb: "Umhlanga" }))).toEqual([]);
  });

  it("pages with limit and offset in a stable price order", async () => {
    const page = async (f: { limit: number; offset?: number }) =>
      (await searchProperties(f)).map((h) => h.propertyId);
    expect(await page({ limit: 2 })).toEqual(["silent", "claimed"]);
    expect(await page({ limit: 2, offset: 2 })).toEqual(["verified"]);
    expect(await page({ limit: 2, offset: 3 })).toEqual([]);
  });

  it("caps an unpaged search at the default limit", async () => {
    for (let i = 0; i < DEFAULT_SEARCH_LIMIT; i++) {
      await db.execute(sql`
        INSERT INTO properties (id,host_id,name,suburb,base_rate_cents,max_guests)
        VALUES (${"bulk" + i},'h1','Bulk','Ballito',90000,2)`);
    }
    expect(await searchProperties({})).toHaveLength(DEFAULT_SEARCH_LIMIT);
  });

  it.each([{ limit: 0 }, { limit: -1 }, { limit: 1.5 }, { limit: 100000 }, { offset: -1 }, { offset: 1e9 }, { offset: MAX_SEARCH_OFFSET + 1 }])(
    "refuses a bad page %j", async (page) => {
      await expect(searchProperties(page)).rejects.toBeInstanceOf(SearchFilterError);
    });

  it("names the field and the bound when offset is too deep, and allows the bound itself", async () => {
    await expect(searchProperties({ offset: MAX_SEARCH_OFFSET + 1 }))
      .rejects.toThrow(/offset must be .* 0 to 10000/);
    await expect(searchProperties({ offset: MAX_SEARCH_OFFSET })).resolves.toEqual([]);
  });

  // Pinning `now` into the past must also move "today" for the date check.
  it("validates stay dates against the supplied now, not the real clock", async () => {
    const pinned = new Date("2020-01-01T10:00:00Z");
    await expect(searchProperties({ checkIn: "2020-02-01", checkOut: "2020-02-03" }, pinned))
      .resolves.toHaveLength(3);
    await expect(searchProperties({ checkIn: "2019-12-30", checkOut: "2020-01-03" }, pinned))
      .rejects.toBeInstanceOf(StayError);
  });

  async function hold(id: string, heldUntil: string) {
    await db.execute(sql`
      INSERT INTO bookings (id,property_id,guest_name,guest_email,guest_phone,
                            check_in,check_out,guests,nightly_cents,total_cents,status,held_until)
      VALUES (${id},'verified','G','g@x.co.za','0821234567','2027-03-02','2027-03-06',2,340000,340000,
              'held', ${heldUntil}::timestamptz)`);
  }

  it("does not let a lapsed hold block the dates before the sweeper runs", async () => {
    await hold("lapsed", new Date(Date.now() - 60_000).toISOString());
    expect(await ids(searchProperties({ checkIn: "2027-03-03", checkOut: "2027-03-05" })))
      .toContain("verified");
  });

  it("still lets a live hold block the dates", async () => {
    await hold("live", new Date(Date.now() + 600_000).toISOString());
    expect(await ids(searchProperties({ checkIn: "2027-03-03", checkOut: "2027-03-05" })))
      .not.toContain("verified");
  });
});

