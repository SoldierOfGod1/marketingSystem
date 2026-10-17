/**
 * A local walkthrough of the whole engine, for seeing it work rather than
 * trusting the test suite. Run it with `npm run demo`.
 *
 * It wipes the database it points at, so it refuses to run against anything
 * the test guard would refuse. Paystack is never called: the one network call
 * (initialising a transaction) is stubbed, and nothing here touches real money.
 *
 * Read the output top to bottom. The point to watch for is the moment the same
 * search returns a different answer because evidence was approved, and the
 * moment a badge disappears because the host edited the claim underneath it.
 */
import "dotenv/config";
import { assertDisposableDatabase } from "../tests/guard";
import { db, sql } from "./db/client";
import { rand } from "./domain/money";
import { quote } from "./domain/quote";
import { createHold, createPayment } from "./domain/booking";
import { resolveResilience, updateClaims } from "./domain/claims";
import { submitEvidence, approveEvidence } from "./domain/evidence";
import { searchProperties } from "./domain/search";
import { commissionFor } from "./domain/commission";
import { expireStaleHolds } from "./jobs/expire-holds";

assertDisposableDatabase(process.env.DATABASE_URL);

const HOST = "demo-host";
const COTTAGE = "demo-cottage";
const NEIGHBOUR = "demo-neighbour";

function heading(text: string): void {
  console.log(`\n\x1b[1m${text}\x1b[0m`);
}

function line(label: string, value: string): void {
  console.log(`  ${label.padEnd(26)} ${value}`);
}

/** A stay a month out, so it is never in the past however long this file sits here. */
function stay(): { checkIn: string; checkOut: string } {
  const day = (n: number) =>
    new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
  return { checkIn: day(30), checkOut: day(34) };
}

async function seed(): Promise<void> {
  for (const table of [
    "property_evidence", "payouts", "payments", "bookings", "property_rates",
    "properties", "hosts",
  ]) {
    await db.execute(sql`DELETE FROM ${sql.raw(table)}`);
  }
  await db.execute(sql`
    INSERT INTO hosts (id,name,email) VALUES (${HOST},'Demo Host','host@example.co.za')`);

  // A cottage that claims solar covering the whole property, and fibre on the
  // backup. Nothing is proven yet.
  await db.execute(sql`
    INSERT INTO properties (id,host_id,name,suburb,base_rate_cents,cleaning_fee_cents,max_guests,
                            backup_power_kind,backup_power_scope,backup_power_hours,
                            fibre_down_mbps,router_on_backup,security_armed_response)
    VALUES (${COTTAGE},${HOST},'Seaside Cottage','Ballito',85000,35000,4,
            'solar','whole_property',8,200,true,true)`);

  // A neighbour claiming nothing at all, to show "absent" is not "no".
  await db.execute(sql`
    INSERT INTO properties (id,host_id,name,suburb,base_rate_cents,max_guests)
    VALUES (${NEIGHBOUR},${HOST},'Plain Flat','Ballito',70000,4)`);
}

async function showSearch(label: string, verifiedOnly: boolean): Promise<void> {
  const hits = await searchProperties({
    suburb: "ballito", // deliberately lower case: the match is case-insensitive
    guests: 2,
    minBackupScope: "essentials",
    verifiedOnly,
  });
  heading(label);
  if (hits.length === 0) {
    console.log("  (nothing matched)");
    return;
  }
  for (const hit of hits) {
    const power = hit.resilience.backupPowerScope;
    line(hit.name, `${power.state.toUpperCase()} — ${power.value ?? "not stated"}`);
  }
}

async function main(): Promise<void> {
  console.log("ExpressBNB engine — local walkthrough");
  console.log(`Database: ${process.env.DATABASE_URL?.replace(/:[^:@]*@/, ":***@")}`);

  await seed();

  heading("1. Two listings in Ballito, neither proven");
  line("Seaside Cottage", "claims solar, whole property, fibre on backup");
  line("Plain Flat", "says nothing about power at all");

  await showSearch("2. A guest searches for backup power covering the essentials", false);
  console.log("  Both the cottage's claims are CLAIMED — stated, not proven.");

  await showSearch("3. The same search, verified only", true);
  console.log("  Nothing. No evidence has been approved, so no badge is earned.");

  heading("4. The host sends a photograph of the installation");
  const { evidenceId } = await submitEvidence({
    propertyId: COTTAGE,
    claim: "backup_power_scope",
    fileKey: "demo/solar-install.jpg",
    note: "Inverter and battery bank in the utility room",
  });
  line("evidence", `${evidenceId.slice(0, 8)} — pending your review`);

  heading("5. You approve it");
  await approveEvidence(evidenceId, "baptista");
  const resolved = await resolveResilience(COTTAGE);
  line("backup power scope", `${resolved.backupPowerScope.state} (${resolved.backupPowerScope.value})`);
  line("fibre speed", `${resolved.fibreDownMbps.state} (${resolved.fibreDownMbps.value} Mbps)`);
  line("runtime", `${resolved.backupPowerHours.state} (${resolved.backupPowerHours.value}h, never verifiable)`);
  line("electric fence", `${resolved.securityElectricFence.state} (never mentioned)`);

  await showSearch("6. The verified-only search now finds it", true);
  console.log("  One approved photograph, one badge — and only for the claim it proved.");

  heading("7. The host quietly upgrades a different claim");
  const { supersededClaims } = await updateClaims(COTTAGE, { fibreDownMbps: 1000 });
  line("claims superseded", supersededClaims.join(", ") || "(none)");
  console.log("  Only fibre changed, so only fibre's evidence would be invalidated.");
  console.log("  The scope badge survives, because its photograph still proves its claim.");

  heading("8. Now the host edits the claim the photograph proved");
  const after = await updateClaims(COTTAGE, { backupPowerScope: "essentials" });
  line("claims superseded", after.supersededClaims.join(", "));
  const dropped = await resolveResilience(COTTAGE);
  line("backup power scope", `${dropped.backupPowerScope.state} (${dropped.backupPowerScope.value})`);
  console.log("  The badge is gone. The photograph showed whole-property; the claim now says");
  console.log("  essentials, so the proof no longer matches and has to be re-submitted.");

  heading("9. A guest books it");
  const { checkIn, checkOut } = stay();
  const q = quote(
    { baseRateCents: 85000, cleaningFeeCents: 35000, minNights: 1, maxGuests: 4 },
    [], checkIn, checkOut, 2,
  );
  line("stay", `${checkIn} to ${checkOut} (${q.nights} nights)`);
  for (const l of q.lines) line(l.label, rand(l.cents));
  line("total", rand(q.totalCents));

  const hold = await createHold({
    propertyId: COTTAGE, checkIn, checkOut, guests: 2,
    guest: { name: "Thandi", email: "thandi@example.co.za", phone: "0821234567" },
  });
  line("held until", hold.heldUntil.toISOString().slice(11, 19) + " (15 minutes)");

  heading("10. The server decides the price, not the browser");
  const payment = await createPayment(hold.bookingId, {
    initialise: async () => ({ authorizationUrl: "https://checkout.paystack.test/demo" }),
  });
  line("reference", payment.reference.slice(0, 20) + "…");
  line("amount taken from", `the booking row — ${rand(payment.amountCents)}`);
  const split = commissionFor(payment.amountCents);
  line("your 12%", rand(split.commissionCents));
  line("host keeps", rand(split.netCents));
  console.log("  On Airbnb at 15.5% the host would keep " +
    rand(payment.amountCents - Math.round(payment.amountCents * 0.155)) + ".");

  heading("11. Those dates are now unbookable by anyone else");
  try {
    await createHold({
      propertyId: COTTAGE, checkIn, checkOut, guests: 2,
      guest: { name: "Someone Else", email: "else@example.co.za", phone: "0820000000" },
    });
    console.log("  \x1b[31mA second hold succeeded — that must never happen.\x1b[0m");
  } catch (err) {
    line("second attempt", (err as Error).message);
    console.log("  Refused by a database constraint, not by application code.");
  }

  heading("12. The guest abandons the payment, and the sweeper releases the dates");
  const swept = await expireStaleHolds(new Date(Date.now() + 16 * 60 * 1000));
  line("holds expired", String(swept));
  const reheld = await createHold({
    propertyId: COTTAGE, checkIn, checkOut, guests: 2,
    guest: { name: "Next Guest", email: "next@example.co.za", phone: "0829999999" },
  });
  line("dates re-booked by", `another guest — ${reheld.bookingId.slice(0, 8)}`);
  console.log("  This is the job that must run every minute in production. Nothing");
  console.log("  schedules it yet, so without `npm run jobs` the dates stay blocked.");

  console.log("\nDone. The data is still in the database if you want to look at it.\n");
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("\nDemo failed:", err);
    process.exit(1);
  });
