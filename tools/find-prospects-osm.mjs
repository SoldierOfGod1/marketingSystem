/**
 * Finds candidate businesses with a phone number and no website, from
 * OpenStreetMap via the Overpass API. Free, keyless, no card.
 *
 *   node tools/find-prospects-osm.mjs
 *   node tools/find-prospects-osm.mjs --areas durbanville,rivonia
 *
 * IMPORTANT — these are CANDIDATES, not verified prospects.
 *
 * Google's Places API reports a website field authoritatively: no field means
 * no website. OpenStreetMap only records what a volunteer happened to tag, so a
 * missing `website` tag means "nobody wrote one down", which is not the same
 * thing. A test run returned Spur and Pizza Hut as "no website".
 *
 * So the pipeline is: this tool proposes, then each candidate is checked
 * (a chain-name filter here, then a real look before anyone is contacted).
 *
 * Overpass is a shared free service. Queries are tiled, rate-limited and
 * retried politely; do not remove the delays.
 */
import { writeFileSync } from "node:fs";

const ENDPOINT = "https://overpass-api.de/api/interpreter";
const UA = "novavida-prospecting/1.0 (info@novavidabusinesssolutions.co.za)";

/** south, west, north, east */
const AREAS = {
  durbanville:   [-33.86, 18.60, -33.78, 18.70],
  bellville:     [-33.92, 18.60, -33.85, 18.68],
  parow:         [-33.92, 18.56, -33.87, 18.63],
  brackenfell:   [-33.89, 18.68, -33.83, 18.75],
  rivonia:       [-26.08, 28.03, -26.02, 28.09],
  randburg:      [-26.12, 27.97, -26.06, 28.04],
  "kempton-park":[-26.12, 28.20, -26.05, 28.28],
  edenvale:      [-26.16, 28.13, -26.10, 28.20],
};

/** Tag groups queried separately — one big query times out, small ones do not. */
const GROUPS = [
  'nwr["name"]["shop"]',
  'nwr["name"]["amenity"~"^(restaurant|cafe|fast_food|bar|pub|veterinary|dentist|doctors|pharmacy|driving_school|childcare|kindergarten)$"]',
  'nwr["name"]["craft"]',
  'nwr["name"]["tourism"~"^(guest_house|hotel|hostel|apartment)$"]',
  'nwr["name"]["leisure"~"^(fitness_centre|sports_centre)$"]',
  'nwr["name"]["office"]',
];

/** Franchises have a corporate website whether or not OSM knows it. */
const CHAINS = /\b(spur|pizza hut|kfc|steers|debonairs|nando|wimpy|mcdonald|roco|burger king|mugg ?& ?bean|vida e|seattle|woolworths|pick n pay|checkers|shoprite|spar|clicks|dis-?chem|pep\b|ackermans|cash ?crusaders|engen|shell|caltex|sasol|bp\b|total\b|hungry lion|chicken licken|fishaways|milky lane|kauai|col'?cacchio|panarottis|john dory|ocean basket|simply asia|krispy|starbucks|dominos?|subway|anytime fitness|virgin active|planet fitness|curves|sorbet|toni ?& ?guy|supercuts)\b/i;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function overpass(query, attempt = 1) {
  const res = await fetch(ENDPOINT, {
    method: "POST",
    headers: { "User-Agent": UA, "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ data: query }),
  });
  if (res.status === 429 || res.status === 504) {
    if (attempt >= 4) throw new Error(`Overpass ${res.status} after ${attempt} attempts`);
    const wait = attempt * 8000;
    process.stdout.write(`[${res.status}, waiting ${wait / 1000}s] `);
    await sleep(wait);
    return overpass(query, attempt + 1);
  }
  if (!res.ok) throw new Error(`Overpass HTTP ${res.status}`);
  return (await res.json()).elements ?? [];
}

const wanted = (process.argv.includes("--areas")
  ? process.argv[process.argv.indexOf("--areas") + 1].split(",").map((s) => s.trim())
  : Object.keys(AREAS)).filter((a) => AREAS[a]);

const phoneOf = (t) => t.phone || t["contact:phone"] || t["contact:mobile"] || "";
const siteOf  = (t) => t.website || t["contact:website"] || t["contact:facebook"] || "";
const kindOf  = (t) => t.shop || t.amenity || t.craft || t.tourism || t.leisure || t.office || "";

const found = new Map();
let seenNamed = 0, hadSite = 0, chains = 0;

for (const area of wanted) {
  const bbox = AREAS[area].join(",");
  process.stdout.write(`${area}: `);
  for (const g of GROUPS) {
    const q = `[out:json][timeout:50];(${g}(${bbox}););out tags 900;`;
    let els = [];
    try {
      els = await overpass(q);
    } catch (err) {
      process.stdout.write(`x`);
      continue;
    }
    for (const e of els) {
      const t = e.tags || {};
      if (!t.name) continue;
      seenNamed += 1;
      if (siteOf(t)) { hadSite += 1; continue; }
      if (!phoneOf(t)) continue;
      if (CHAINS.test(t.name)) { chains += 1; continue; }
      const key = `${t.name}|${phoneOf(t)}`;
      if (found.has(key)) continue;
      found.set(key, {
        name: t.name,
        kind: kindOf(t),
        area,
        phone: phoneOf(t).replace(/\s+/g, " ").trim(),
        street: [t["addr:housenumber"], t["addr:street"], t["addr:suburb"]].filter(Boolean).join(" "),
        osm: `https://www.openstreetmap.org/${e.type}/${e.id}`,
      });
    }
    process.stdout.write(".");
    await sleep(2500); // shared free service — be a good citizen
  }
  process.stdout.write("\n");
}

const rows = [...found.values()].sort((a, b) => a.area.localeCompare(b.area) || a.name.localeCompare(b.name));
const csv = [
  "name,kind,area,phone,street,osm,website_verified",
  ...rows.map((r) => [r.name, r.kind, r.area, r.phone, r.street, r.osm, "NOT CHECKED"]
    .map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")),
].join("\n");
writeFileSync("prospects-osm.csv", csv, "utf8");

console.log(`\n${seenNamed} named businesses seen`);
console.log(`${hadSite} already have a website tag`);
console.log(`${chains} skipped as franchises`);
console.log(`${rows.length} CANDIDATES with a phone and no website tag -> prospects-osm.csv`);
console.log(`\nEvery row says NOT CHECKED for a reason: a missing OSM tag is not proof`);
console.log(`the business has no website. Verify before contacting anyone.`);
