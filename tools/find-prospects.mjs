/**
 * Finds businesses on Google that have no website.
 *
 *   GOOGLE_PLACES_KEY=... node tools/find-prospects.mjs
 *   GOOGLE_PLACES_KEY=... node tools/find-prospects.mjs --areas "Durbanville,Bellville" --trades "plumber,restaurant"
 *   GOOGLE_PLACES_KEY=... node tools/find-prospects.mjs --dry-run      (cost estimate only)
 *
 * Google's Places API returns a `websiteUri` for every listing that has one.
 * A listing with no `websiteUri` has no website — that is a fact from Google's
 * own index, not an inference from a directory that may simply be out of date.
 * Every other route we tried (SA directories, aggregators, plain search) either
 * hides contact details or never records whether a site exists.
 *
 * Output: prospects.csv, sorted so the best targets are at the top — trading
 * businesses with reviews and a phone number, and nowhere to send anyone.
 */
import { writeFileSync } from "node:fs";

const KEY = process.env.GOOGLE_PLACES_KEY;
if (!KEY) {
  console.error("GOOGLE_PLACES_KEY is not set.");
  console.error("  Enable 'Places API (New)' in Google Cloud, create an API key, then:");
  console.error('  GOOGLE_PLACES_KEY=AIza... node tools/find-prospects.mjs');
  process.exit(1);
}

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};

const AREAS = arg("areas",
  "Durbanville,Bellville,Parow,Brackenfell,Kuils River,Goodwood," +
  "Rivonia,Randburg,Kempton Park,Edenvale,Benoni,Roodepoort").split(",").map((s) => s.trim());

const TRADES = arg("trades",
  "plumber,electrician,hair salon,barber,restaurant,takeaway,coffee shop,bakery," +
  "guest house,dentist,veterinarian,panel beater,nursery school,gym,butchery").split(",").map((s) => s.trim());

const dryRun = process.argv.includes("--dry-run");
const COST_PER_CALL = 0.032; // Text Search (New), Essentials tier, USD
const calls = AREAS.length * TRADES.length;

console.log(`${AREAS.length} areas x ${TRADES.length} trades = ${calls} searches`);
console.log(`Estimated cost: $${(calls * COST_PER_CALL).toFixed(2)} ` +
            `(Google's free tier is $200/month, so this should bill nothing)`);
if (dryRun) process.exit(0);

const FIELDS = [
  "places.displayName", "places.formattedAddress", "places.nationalPhoneNumber",
  "places.websiteUri", "places.rating", "places.userRatingCount",
  "places.googleMapsUri", "places.primaryTypeDisplayName", "places.businessStatus",
].join(",");

async function search(query) {
  const res = await fetch("https://places.googleapis.com/v1/places:searchText", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": KEY,
      "X-Goog-FieldMask": FIELDS,
    },
    body: JSON.stringify({ textQuery: query, regionCode: "ZA", languageCode: "en", maxResultCount: 20 }),
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`HTTP ${res.status}: ${body.slice(0, 300)}`);
  }
  return (await res.json()).places ?? [];
}

const seen = new Map();
let searched = 0, withSite = 0;

for (const area of AREAS) {
  for (const trade of TRADES) {
    const q = `${trade} in ${area}, Cape Town OR Johannesburg, South Africa`;
    let places = [];
    try {
      places = await search(`${trade} in ${area}, South Africa`);
    } catch (err) {
      console.error(`  ${trade} / ${area}: ${err.message}`);
      continue;
    }
    searched += 1;
    for (const p of places) {
      const name = p.displayName?.text;
      if (!name) continue;
      const key = `${name}|${p.formattedAddress ?? ""}`;
      if (seen.has(key)) continue;

      if (p.websiteUri) { withSite += 1; seen.set(key, null); continue; }
      if (p.businessStatus && p.businessStatus !== "OPERATIONAL") continue;
      if (!p.nationalPhoneNumber) continue;          // unreachable = not a prospect

      seen.set(key, {
        name,
        trade: p.primaryTypeDisplayName?.text ?? trade,
        area,
        phone: p.nationalPhoneNumber,
        address: p.formattedAddress ?? "",
        rating: p.rating ?? "",
        reviews: p.userRatingCount ?? 0,
        maps: p.googleMapsUri ?? "",
      });
    }
    process.stdout.write(".");
  }
}

const rows = [...seen.values()].filter(Boolean)
  // A business with reviews is trading and is being looked for. Those first.
  .sort((a, b) => b.reviews - a.reviews);

const csv = [
  "name,trade,area,phone,rating,reviews,address,maps",
  ...rows.map((r) => [r.name, r.trade, r.area, r.phone, r.rating, r.reviews, r.address, r.maps]
    .map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")),
].join("\n");

writeFileSync("prospects.csv", csv, "utf8");

console.log(`\n\n${searched}/${calls} searches completed`);
console.log(`${rows.length} businesses with NO website and a published phone number`);
console.log(`${withSite} skipped (they already have a website)`);
console.log(`\nWritten to prospects.csv, best first (most reviews = most trading).`);
console.log(`\nNote: these are phone-and-WhatsApp prospects. A business with no website`);
console.log(`usually publishes no email either, so plan to reach them by WhatsApp.`);
