/* ExpressBNB resilience front end.
 *
 * The functions in the first half are deliberate ports of the real engine in
 * apps/booking/src/domain — resilience.ts, claims.ts, search.ts and money.ts.
 * Keeping them faithful is the point: clicking around this page is a genuine
 * test of the rules we built, not a drawing of them.
 *
 * What is NOT here, and cannot be without a server: taking a real card
 * payment, and holding dates so two guests cannot take the same night. That
 * second one is enforced by a database constraint, which a browser has no
 * equivalent of.
 */

/* ---------- money.ts ---------- */

/** Integer cents to the South African convention: R3 750.00, thin space. */
function rand(cents) {
  const whole = Math.trunc(Math.abs(cents) / 100);
  const part = String(Math.abs(cents) % 100).padStart(2, "0");
  const grouped = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  return `${cents < 0 ? "-" : ""}R${grouped}.${part}`;
}

/* ---------- resilience.ts ---------- */

const SCOPE_RANK = { none: 0, essentials: 1, whole_property: 2 };

/** Derived from the one rank map, exactly as the engine does it. */
const SCOPES_AT_LEAST = Object.fromEntries(
  Object.keys(SCOPE_RANK).map((min) => [
    min,
    Object.keys(SCOPE_RANK).filter((c) => SCOPE_RANK[c] >= SCOPE_RANK[min]),
  ]),
);

function scopeAtLeast(actual, minimum) {
  if (actual === null || actual === undefined) return false;
  return SCOPES_AT_LEAST[minimum].includes(actual);
}

/* ---------- claims.ts ---------- */

/**
 * A claim is verified only when the host stated it AND an approval for it is
 * inside the freshness window. A stated claim with no fresh approval is
 * "claimed" and must render visibly weaker — otherwise this is an amenity
 * checkbox with new labels. Absent is a third state, not a synonym for "no":
 * a place that never mentioned an electric fence has not told us it lacks one.
 */
function resolveClaim(value, approvedOn, cutoff) {
  if (value === null || value === undefined) return { state: "absent", value: null };
  const fresh = approvedOn !== undefined && new Date(approvedOn).getTime() > cutoff.getTime();
  return { state: fresh ? "verified" : "claimed", value };
}

/** Runtime can never be verified: a photograph shows an inverter, not how long it lasts. */
function statedClaim(value) {
  if (value === null || value === undefined) return { state: "absent", value: null };
  return { state: "claimed", value };
}

function freshnessCutoff(freshnessDays, now) {
  return new Date(now.getTime() - freshnessDays * 86400000);
}

function buildResilience(listing, freshnessDays, now) {
  const cutoff = freshnessCutoff(freshnessDays, now);
  const c = listing.claims;
  const a = listing.approvals || {};
  const at = (claim) => a[claim];
  return {
    backupPowerKind: resolveClaim(c.backup_power_kind, at("backup_power_kind"), cutoff),
    backupPowerScope: resolveClaim(c.backup_power_scope, at("backup_power_scope"), cutoff),
    backupPowerHours: statedClaim(c.backup_power_hours),
    fibreDownMbps: resolveClaim(c.fibre_down_mbps, at("fibre_down_mbps"), cutoff),
    routerOnBackup: resolveClaim(c.router_on_backup, at("router_on_backup"), cutoff),
    securityArmedResponse: resolveClaim(c.security_armed_response, at("security_armed_response"), cutoff),
    securityElectricFence: resolveClaim(c.security_electric_fence, at("security_electric_fence"), cutoff),
    securityGated: resolveClaim(c.security_gated, at("security_gated"), cutoff),
    securitySecureParking: resolveClaim(c.security_secure_parking, at("security_secure_parking"), cutoff),
  };
}

/* ---------- search.ts ---------- */

/**
 * Every resilience filter is a claim filter. With verifiedOnly, each one also
 * requires a fresh approval for THAT SAME claim — not just any approval. Get
 * that wrong and one approved inverter photo makes the fibre look verified
 * too, which is a badge the evidence contradicts.
 */
function matches(listing, f, freshnessDays, now) {
  const r = buildResilience(listing, freshnessDays, now);
  const ok = (resolved, predicate) => {
    if (!predicate(resolved.value)) return false;
    if (f.verifiedOnly && resolved.state !== "verified") return false;
    return true;
  };

  if (f.suburb && listing.suburb.toLowerCase().trim() !== f.suburb.toLowerCase().trim()) return false;
  if (activeSuburbs && !activeSuburbs.includes(listing.suburb)) return false;
  if (activeVertical && (listing.vertical || "rental") !== activeVertical) return false;
  if (f.guests && listing.maxGuests < f.guests) return false;

  if (f.minBackupScope && !ok(r.backupPowerScope, (v) => scopeAtLeast(v, f.minBackupScope))) return false;
  if (f.minFibre && !ok(r.fibreDownMbps, (v) => typeof v === "number" && v >= f.minFibre)) return false;
  if (f.routerOnBackup && !ok(r.routerOnBackup, (v) => v === true)) return false;
  if (f.armedResponse && !ok(r.securityArmedResponse, (v) => v === true)) return false;

  return true;
}

/* ---------- quote.ts ---------- */

/** The day after an ISO date, as an ISO date. */
function addDays(iso, days) {
  const t = Date.parse(`${iso}T00:00:00Z`);
  if (Number.isNaN(t)) return iso;
  return new Date(t + days * 86400000).toISOString().slice(0, 10);
}

function nightsBetween(checkIn, checkOut) {
  const a = Date.parse(`${checkIn}T00:00:00Z`);
  const b = Date.parse(`${checkOut}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.round((b - a) / 86400000);
}

function quoteFor(listing, nights) {
  const n = nights > 0 ? nights : 1;
  const nightly = listing.baseRateCents * n;
  const fees = listing.cleaningFeeCents;
  return { nights: n, nightly, fees, total: nightly + fees };
}

/** Set by the category strip when a region covers several suburbs. */
let activeSuburbs = null;

/** Set by the vertical tabs: rental, hotel, tours, activity, or null for all. */
let activeVertical = null;

/* ---------- rendering ---------- */

const SCOPE_WORDS = {
  whole_property: "Whole place",
  essentials: "Essentials",
  none: "None",
};
const KIND_WORDS = {
  solar: "Solar + battery",
  inverter: "Inverter",
  generator: "Generator",
  none: "No backup",
};

const SEAL_MARK =
  '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
  '<path d="M12 2l2.4 1.8 3-.3 1 2.8 2.6 1.5-1 2.9 1 2.9-2.6 1.5-1 2.8-3-.3L12 22l-2.4-1.8-3 .3-1-2.8L3 16.2l1-2.9-1-2.9 2.6-1.5 1-2.8 3 .3z" fill="currentColor" opacity=".3"/>' +
  '<path d="M8.4 12.3l2.5 2.5 4.8-5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

const STATE_WORD = { verified: "Verified", claimed: "Host states", absent: "Not stated" };

/** One line of the certification block. The state word is never omitted —
 *  a value with no provenance beside it is how a claim passes for a fact. */
function certRow(key, resolved, format) {
  const { state, value } = resolved;
  const shown = state === "absent" ? "—" : format(value);
  return `<div class="cert-row s-${state}">
      <span class="cert-dot"></span>
      <span class="cert-key">${key}</span>
      <span class="cert-val">${shown}</span>
      <span class="cert-state">${STATE_WORD[state]}</span>
    </div>`;
}

/** wa.me takes digits only — no plus, no spaces. */
const WA_NUMBER = "27502161423";

/* ---------- saved places ----------
   Per-browser only: private windows and blocked site data must still render
   the page, so every access is guarded. */

const SAVED_KEY = "expressbnb:saved";

function loadSaved() {
  try {
    const raw = localStorage.getItem(SAVED_KEY);
    return new Set(raw ? JSON.parse(raw) : []);
  } catch (err) {
    return new Set();
  }
}

const saved = loadSaved();

function toggleSaved(id, pressed) {
  if (pressed) saved.add(id); else saved.delete(id);
  try {
    localStorage.setItem(SAVED_KEY, JSON.stringify([...saved]));
  } catch (err) {
    /* Storage is unavailable. The heart still works for this visit. */
  }
}

/* ---------- the score ----------
   Booking.com's 8.9 badge works because it is one number you can sort on.
   Theirs averages opinions. Ours counts evidence: how many of the nine claims
   a place makes have been proven, out of how many it makes at all. A place
   that claims little and proves it is not punished for claiming little. */

const SCORE_WORDS = [
  [1.0,  "Fully proven"],
  [0.75, "Mostly proven"],
  [0.5,  "Half proven"],
  [0.01, "Partly proven"],
  [0,    "Nothing proven"],
];

function scoreFor(listing, freshnessDays, now) {
  const r = buildResilience(listing, freshnessDays, now);
  const states = Object.values(r).map((c) => c.state);
  const stated = states.filter((s) => s !== "absent").length;
  const proven = states.filter((s) => s === "verified").length;
  const ratio = stated === 0 ? 0 : proven / stated;
  const word = SCORE_WORDS.find(([at]) => ratio >= at)[1];
  return { proven, stated, ratio, word };
}

function scoreBadge(score) {
  if (score.stated === 0) {
    return `<span class="score score--none" title="This host has not stated any of the nine claims">
      <span class="score-n">&ndash;</span><span class="score-w">Nothing stated</span></span>`;
  }
  const cls = score.proven === 0 ? "score--claimed"
            : score.ratio >= 0.75 ? "score--high" : "score--mid";
  return `<span class="score ${cls}">
    <span class="score-n">${score.proven}<small>/${score.stated}</small></span>
    <span class="score-w">${score.word}</span>
  </span>`;
}

/**
 * How long ago the most recent approval was looked at, and whether that is
 * still inside the freshness window. Old evidence must not read as a
 * reassurance: past the window it has lapsed, and the badge is already gone.
 */
function lastChecked(listing, freshnessDays, now) {
  const dates = Object.values(listing.approvals || {})
    .map((d) => Date.parse(`${d}T00:00:00Z`))
    .filter((t) => !Number.isNaN(t));
  if (dates.length === 0) return null;

  const days = Math.floor((now.getTime() - Math.max(...dates)) / 86400000);
  const ago =
    days <= 0 ? "today" :
    days === 1 ? "yesterday" :
    days < 30 ? `${days} days ago` :
    `${Math.round(days / 30)} month${Math.round(days / 30) === 1 ? "" : "s"} ago`;

  return { ago, stale: days > freshnessDays };
}

/** The total a guest actually pays, once dates are chosen. */
function stayTotal(listing, f) {
  if (!listing.baseRateCents) return null;     // nothing to add up
  const nights = nightsBetween(f.checkIn, f.checkOut);
  if (nights <= 0) return null;
  const q = quoteFor(listing, nights);
  return { nights, total: q.total };
}

function cardFor(listing, freshnessDays, now, f) {
  const r = buildResilience(listing, freshnessDays, now);
  const anyVerified = Object.values(r).some((c) => c.state === "verified");
  const score = scoreFor(listing, freshnessDays, now);
  const checked = lastChecked(listing, freshnessDays, now);
  const stay = f ? stayTotal(listing, f) : null;

  return `<div class="card-slot">
    <a class="card" href="listing.html?id=${encodeURIComponent(listing.id)}">
    <div class="card-media">
      ${listing.photo
        ? `<img src="${listing.photo}" alt="${listing.name}${listing.suburb ? `, ${listing.suburb}` : ""}"
             width="1100" height="825" loading="lazy" decoding="async">`
        : `<span class="no-photo"><em>No photograph yet</em>${listing.suburb}</span>`}
      ${anyVerified ? `<span class="seal">${SEAL_MARK} Verified</span>` : ""}
    </div>
    <div class="card-body">
      <div class="card-top">
        <span class="card-where label">${[listing.suburb, listing.province].filter(Boolean).join(" &middot; ") || "Location to confirm"}</span>
        ${scoreBadge(score)}
      </div>
      <h3 class="card-name">${listing.name}</h3>
      <p class="card-blurb">${listing.blurb}</p>
      <div class="cert">
        ${certRow("Backup power", r.backupPowerScope, (v) => SCOPE_WORDS[v] || v)}
        ${certRow("Fibre", r.fibreDownMbps, (v) => `${v} Mbps`)}
        ${certRow("Armed response", r.securityArmedResponse, (v) => (v ? "Yes" : "No"))}
      </div>
      <ul class="tags">
        <li class="tag tag--good">Free cancellation to 7 days before</li>
        <li class="tag tag--good">No service fee</li>
        ${checked
          ? (checked.stale
              ? `<li class="tag tag--stale">Evidence lapsed &mdash; last seen ${checked.ago}</li>`
              : `<li class="tag">Evidence checked ${checked.ago}</li>`)
          : ""}
      </ul>
      <div class="card-foot">
        ${listing.baseRateCents
          ? `<span class="price">${rand(listing.baseRateCents)} <small>a night</small></span>`
          : `<span class="price price--ask">Price on request</span>`}
        ${stay && listing.baseRateCents
          ? `<span class="card-total">${rand(stay.total)} total<small>${stay.nights} night${stay.nights === 1 ? "" : "s"}, all in</small></span>`
          : `<span class="card-go">View &rarr;</span>`}
      </div>
    </div>
    </a>
    <button class="heart" type="button" data-save="${listing.id}"
      aria-label="Save ${listing.name}" aria-pressed="${saved.has(listing.id)}">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20.3 4.6 13a4.7 4.7 0 0 1 0-6.7 4.7 4.7 0 0 1 6.7 0l.7.7.7-.7a4.7 4.7 0 0 1 6.7 0 4.7 4.7 0 0 1 0 6.7Z"/></svg>
    </button>
  </div>`;
}

/* Booking.com's sort bar, with its options replaced by the two that mean
   something here. "Most proven" is the default, because sorting by evidence
   is the argument the whole site makes. */

/** Unknown is not cheap and not dear. It sorts last either way. */
const byPrice = (dir) => (a, b) => {
  const x = a.baseRateCents, y = b.baseRateCents;
  if (!x && !y) return 0;
  if (!x) return 1;
  if (!y) return -1;
  return dir * (x - y);
};

const SORTS = {
  proven: (a, b) => b._score.proven - a._score.proven ||
                    b._score.ratio - a._score.ratio ||
                    byPrice(1)(a, b),
  cheap:  byPrice(1),
  dear:   byPrice(-1),
  guests: (a, b) => (b.maxGuests || 0) - (a.maxGuests || 0),
};

function sortHits(hits, freshnessDays, now) {
  const how = document.getElementById("f-sort")?.value || "proven";
  const scored = hits.map((l) => Object.assign(Object.create(Object.getPrototypeOf(l)), l,
    { _score: scoreFor(l, freshnessDays, now) }));
  return scored.sort(SORTS[how] || SORTS.proven);
}

function readFilters() {
  const val = (id) => document.getElementById(id)?.value.trim() || "";
  const on = (id) => document.getElementById(id)?.checked || false;
  const num = (id) => {
    const n = Number(val(id));
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  return {
    suburb: val("f-suburb"),
    guests: num("f-guests"),
    checkIn: val("f-in"),
    checkOut: val("f-out"),
    minBackupScope: val("f-scope") || null,
    minFibre: num("f-fibre"),
    routerOnBackup: on("f-router"),
    armedResponse: on("f-armed"),
    verifiedOnly: on("f-verified"),
  };
}

function render(data) {
  const now = new Date();
  const f = readFilters();
  const hits = data.listings.filter((l) => matches(l, f, data.freshnessDays, now));

  const grid = document.getElementById("grid");
  const count = document.getElementById("count");

  // A Zanzibar package is not a "place", and a horse outride is not either.
  const NOUN = { hotel: ["hotel", "hotels"], tours: ["package", "packages"],
                 activity: ["experience", "experiences"] };
  const [one, many] = NOUN[activeVertical] || ["place", "places"];
  count.textContent =
    `${hits.length} of ${data.listings.length} ${hits.length === 1 ? one : many}` +
    (f.verifiedOnly ? " · verified claims only" : "");

  if (hits.length === 0) {
    grid.innerHTML = `<div class="empty">
      <strong>Nothing matches that.</strong>
      With <em>verified only</em> switched on, a place has to have sent us proof
      for the exact thing you filtered on — not proof of something else.
      Try switching it off to see what hosts are claiming.
    </div>`;
    return;
  }

  grid.innerHTML = sortHits(hits, data.freshnessDays, now)
    .map((l) => cardFor(l, data.freshnessDays, now, f))
    .join("");
}

/* ---------- the rail ----------
   A teaser row, not a second search. It shows only places where we have
   approved evidence, which is the one row Airbnb could not run. */

function renderRail(data) {
  const el = document.getElementById("rail");
  if (!el) return;

  const now = new Date();
  const proven = data.listings.filter((l) => {
    const r = buildResilience(l, data.freshnessDays, now);
    return Object.values(r).some((c) => c.state === "verified");
  });

  if (proven.length === 0) {
    document.querySelector(".rail-wrap")?.setAttribute("hidden", "");
    return;
  }

  if (!el.querySelector(".card-slot")) {
    el.innerHTML = proven.map((l) => cardFor(l, data.freshnessDays, now, null)).join("");
  }

  const prev = document.querySelector('[data-rail="prev"]');
  const next = document.querySelector('[data-rail="next"]');
  // One card plus its gap, measured rather than assumed, so a flick lands
  // on a card at any width.
  const step = () => {
    const card = el.firstElementChild;
    return card ? card.getBoundingClientRect().width + 24 : el.clientWidth;
  };
  const sync = () => {
    const max = el.scrollWidth - el.clientWidth - 2;
    // A row that fits needs no arrows at all. Two dimmed ones read as broken.
    document.querySelector(".rail-nav")?.toggleAttribute("hidden", max <= 0);
    if (prev) prev.disabled = el.scrollLeft <= 2;
    if (next) next.disabled = el.scrollLeft >= max;
  };
  prev?.addEventListener("click", () => { el.scrollLeft -= step(); });
  next?.addEventListener("click", () => { el.scrollLeft += step(); });
  el.addEventListener("scroll", sync, { passive: true });
  sync();
}

/* ---------- listing detail ---------- */

function detailRow(label, resolved, format, verifiableNote) {
  const { state, value } = resolved;
  const note =
    state === "verified" ? "We asked for evidence, and approved it." :
    state === "claimed" ? (verifiableNote || "The host states this. We have not seen proof of it.") :
    "The host has not told us either way.";
  const shown = state === "absent" ? "—" : format(value);
  return `<div class="row s-${state}">
      <span class="row-key">${label}</span>
      <span class="row-val">${shown}</span>
      <span class="row-note">${note}</span>
    </div>`;
}

/** One group of the certificate — Power, Connectivity, Security. */
function certGroup(title, rows, verifiedCount, total) {
  const bar = verifiedCount === 0 ? "" :
    `<span class="group-score">${verifiedCount} of ${total} proven</span>`;
  return `<div class="cert-group">
      <div class="cert-group-head"><h3>${title}</h3>${bar}</div>
      <div class="rows">${rows.join("")}</div>
    </div>`;
}

function renderDetail(data) {
  const id = new URLSearchParams(location.search).get("id");
  const listing = data.listings.find((l) => l.id === id) || data.listings[0];
  const now = new Date();
  const r = buildResilience(listing, data.freshnessDays, now);

  const where = [listing.suburb, listing.province].filter(Boolean).join(" · ");
  document.title = [listing.name, listing.suburb].filter(Boolean).join(", ") + " — Express BNB";
  document.getElementById("d-name").textContent = listing.name;
  // A recovered listing has a name and a photograph and little else. Each
  // part appears only if we actually know it, rather than printing "null".
  document.getElementById("d-where").textContent = [
    where || "Location to confirm",
    listing.bedrooms ? `${listing.bedrooms} bed` : null,
    listing.maxGuests ? `sleeps ${listing.maxGuests}` : null,
  ].filter(Boolean).join(" · ");
  document.getElementById("d-blurb").textContent = listing.blurb ||
    "Carried across from the old Express BNB site. The description, the rate " +
    "and the load-shedding details still have to come from the host, so " +
    "nothing here is claimed or verified yet.";

  const img = document.getElementById("d-photo");
  if (listing.photo) {
    img.src = listing.photo;
    img.alt = `${listing.name}, ${listing.suburb}`;
  } else {
    // No photograph yet. Drop the image rather than render a broken one, and
    // let the hero fall back to its own dark ground.
    img.remove();
    document.querySelector(".detail-hero")?.classList.add("detail-hero--plain");
  }

  document.getElementById("d-rate").innerHTML = listing.baseRateCents
    ? `${rand(listing.baseRateCents)} <small>a night</small>`
    : `<span class="price--ask">Price on request</span>`;

  const all = Object.values(r);
  const proven = all.filter((c) => c.state === "verified").length;
  const stated = all.filter((c) => c.state === "claimed").length;
  const power = [r.backupPowerScope, r.backupPowerKind, r.backupPowerHours];
  const net = [r.fibreDownMbps, r.routerOnBackup];
  const sec = [r.securityArmedResponse, r.securityElectricFence, r.securityGated, r.securitySecureParking];
  const count = (g) => g.filter((c) => c.state === "verified").length;

  document.getElementById("d-cert").innerHTML = `
    <header class="cert-head">
      <div>
        <span class="label">What we checked</span>
        <h2>Vetted for load shedding${proven > 0 ? "" : " — nothing proven yet"}</h2>
      </div>
      <div class="cert-tally">
        <span class="tally-n">${proven}</span>
        <span class="tally-w">proven<br>of ${all.length} claims</span>
      </div>
    </header>
    <p class="cert-intro">
      ${proven > 0
        ? `This host sent us evidence for ${proven} of their claims and we approved it. The other ${stated} they have told us but not shown us, and we say so rather than letting the two look the same.`
        : `This host has made ${stated} claims and sent us evidence for none of them yet. Everything below is their word, which may well be true — we simply have not seen proof.`}
    </p>
    ${certGroup("Power", [
      detailRow("Backup covers", r.backupPowerScope, (v) => SCOPE_WORDS[v] || v),
      detailRow("What kind", r.backupPowerKind, (v) => KIND_WORDS[v] || v),
      detailRow("Roughly how long it lasts", r.backupPowerHours, (v) => `${v} hours`,
        "The host's own estimate, and we never mark it verified. A photograph shows an inverter; it cannot show how long the inverter carries a house."),
    ], count(power), power.length)}
    ${certGroup("Connectivity", [
      detailRow("Fibre", r.fibreDownMbps, (v) => `${v} Mbps`),
      detailRow("Router on the backup", r.routerOnBackup, (v) => (v ? "Yes" : "No")),
    ], count(net), net.length)}
    ${certGroup("Security", [
      detailRow("Armed response", r.securityArmedResponse, (v) => (v ? "Yes" : "No")),
      detailRow("Electric fence", r.securityElectricFence, (v) => (v ? "Yes" : "No")),
      detailRow("Gated complex", r.securityGated, (v) => (v ? "Yes" : "No")),
      detailRow("Secure parking", r.securitySecureParking, (v) => (v ? "Yes" : "No")),
    ], count(sec), sec.length)}
    <footer class="cert-foot">
      If this host changes any claim above, its verification is cancelled on the spot and
      they have to send new proof. A photograph of what was there before does not prove
      what is there now.
    </footer>`;

  // A fact we do not have is left out, not printed as "null guests".
  const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
  document.getElementById("d-facts").innerHTML = [
    listing.maxGuests ? plural(listing.maxGuests, "guest") : null,
    listing.bedrooms ? plural(listing.bedrooms, "bedroom") : null,
    listing.bathrooms ? plural(listing.bathrooms, "bathroom") : null,
    listing.kind,
  ].filter(Boolean).map((f) => `<span>${f}</span>`).join("");

  document.getElementById("d-notes").innerHTML =
    listing.goodToKnow.map((n) => `<li>${n}</li>`).join("");

  document.getElementById("d-drives").innerHTML = listing.getting
    .map(([place, time]) => `<li><span>${place}</span><span class="drive-time">${time}</span></li>`)
    .join("");

  document.getElementById("d-host").innerHTML = `
    <div class="host-mark">${listing.host.name.slice(0, 1)}</div>
    <div>
      <span class="label">Your host</span>
      <h3>${listing.host.name}</h3>
      <p>Listing with us since ${listing.host.since} &middot; usually replies ${listing.host.responds}.</p>
    </div>`;

  // The WhatsApp link carries the place and the dates, so the first message
  // already says what it is about.
  const wa = document.getElementById("q-wa");
  if (wa) {
    const waLink = () => {
      const a = document.getElementById("q-in")?.value;
      const b = document.getElementById("q-out")?.value;
      const when = a && b ? ` for ${a} to ${b}` : "";
      const text = `Hi Express BNB, I'd like to ask about ${listing.name} in ${listing.suburb}${when}.`;
      wa.href = `https://wa.me/${WA_NUMBER}?text=${encodeURIComponent(text)}`;
    };
    waLink();
    document.getElementById("q-in")?.addEventListener("change", waLink);
    document.getElementById("q-out")?.addEventListener("change", waLink);
  }

  document.getElementById("d-quote-seal").innerHTML = proven > 0
    ? `${SEAL_MARK} ${proven} claim${proven === 1 ? "" : "s"} proven`
    : `<span class="unproven">Nothing proven yet</span>`;

  const recalc = () => {
    const inEl = document.getElementById("q-in");
    const outEl = document.getElementById("q-out");
    const lines = document.getElementById("q-lines");
    const n = nightsBetween(inEl.value, outEl.value);

    // Leaving on or before arriving is not a cheap stay, it is not a stay.
    // Quoting a night for it would be a made-up number on a site whose whole
    // argument is that it does not make numbers up.
    if (n <= 0) {
      // The browser rejects an out-date before the in-date, so keep the two
      // in step rather than waiting for the person to notice.
      if (inEl.value) outEl.min = addDays(inEl.value, 1);
      lines.innerHTML = `<p class="quote-warn">Choose a departure date after the arrival date, and the price appears here.</p>`;
      const stale = document.getElementById("q-summary");
      if (stale) stale.textContent = "";
      return;
    }

    if (!listing.baseRateCents) {
      lines.innerHTML = `<p class="quote-warn">We do not have a current rate for this
        one. Send the dates and we will come back with a price.</p>`;
      return;
    }

    const q = quoteFor(listing, n);
    lines.innerHTML = `
      <div class="quote-line"><span>${rand(listing.baseRateCents)} × ${q.nights} night${q.nights === 1 ? "" : "s"}</span><span>${rand(q.nightly)}</span></div>
      <div class="quote-line"><span>Cleaning fee</span><span>${rand(q.fees)}</span></div>
      <div class="quote-line quote-total"><span>Total</span><span>${rand(q.total)}</span></div>`;

    const summary = document.getElementById("q-summary");
    if (summary && !document.getElementById("q-form").hidden) {
      summary.textContent = summaryLine(listing, n);
    }
  };

  const today = new Date();
  const iso = (d) => d.toISOString().slice(0, 10);
  const inEl = document.getElementById("q-in");
  const outEl = document.getElementById("q-out");

  inEl.min = iso(today);
  inEl.value = iso(new Date(today.getTime() + 30 * 86400000));
  outEl.min = addDays(inEl.value, 1);
  outEl.value = iso(new Date(today.getTime() + 34 * 86400000));

  inEl.addEventListener("change", () => {
    outEl.min = inEl.value ? addDays(inEl.value, 1) : iso(today);
    // A stay that has become impossible should move, not sit there wrong.
    if (outEl.value && outEl.value <= inEl.value) outEl.value = outEl.min;
    recalc();
  });
  outEl.addEventListener("change", recalc);
  recalc();

  // Reserve opens the request form rather than doing nothing visible. The
  // dates and the total travel with it, so the message that reaches us is
  // already a booking request and not the start of a conversation.
  const form = document.getElementById("q-form");
  const book = document.getElementById("q-book");

  book.addEventListener("click", () => {
    const nights = nightsBetween(
      document.getElementById("q-in").value,
      document.getElementById("q-out").value);
    if (nights <= 0) {
      formNote(document.getElementById("q-note"), "bad",
        "Pick an arrival and a departure date first — leaving has to be after arriving.");
      form.hidden = false;
      return;
    }
    form.hidden = false;
    document.getElementById("q-summary").textContent = summaryLine(listing, nights);
    book.setAttribute("aria-expanded", "true");
    form.querySelector('input[name="name"]').focus({ preventScroll: true });
    form.scrollIntoView({ behavior: "smooth", block: "nearest" });
  });

  wireReserve(listing);
}

/** The one line that says what is being asked for. */
function summaryLine(listing, nights) {
  const inD = document.getElementById("q-in").value;
  const outD = document.getElementById("q-out").value;
  const when = `${listing.name} · ${inD} to ${outD} · ${nights} night${nights === 1 ? "" : "s"}`;
  if (!listing.baseRateCents) return `${when} · price to be confirmed`;
  return `${when} · ${rand(quoteFor(listing, nights).total)} in total`;
}

/**
 * Posts the request to the same handler the contact form uses, so it reaches
 * the same inbox and leaves the same copy on disk if the mail fails.
 */
function wireReserve(listing) {
  const form = document.getElementById("q-form");
  if (!form) return;
  const note = document.getElementById("q-note");
  const button = form.querySelector('button[type="submit"]');
  const label = button.textContent;
  const FALLBACK = " WhatsApp us on +27 50 216-1423 and we will pick it up there.";

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!form.checkValidity()) { form.reportValidity(); return; }

    const inD = document.getElementById("q-in").value;
    const outD = document.getElementById("q-out").value;
    const nights = nightsBetween(inD, outD);
    if (nights <= 0) {
      formNote(note, "bad", "Leaving has to be after arriving.");
      return;
    }
    const priced = Boolean(listing.baseRateCents);
    const q = priced ? quoteFor(listing, nights) : null;

    // contact.php takes a name, an email, a subject and a message. The
    // booking details go into the message, already added up.
    const body = new FormData();
    body.set("name", form.elements.name.value);
    body.set("email", form.elements.email.value);
    body.set("website", form.elements.website.value);
    body.set("subject", `Booking request — ${listing.name}, ${inD} to ${outD}`);
    body.set("message", [
      `Booking request from the website.`,
      ``,
      `Property:  ${listing.name}, ${listing.suburb}`,
      `Arrive:    ${inD}`,
      `Leave:     ${outD}`,
      `Nights:    ${nights}`,
      priced ? `Rate:      ${rand(listing.baseRateCents)} a night` : `Rate:      not on file — needs quoting`,
      priced ? `Cleaning:  ${rand(q.fees)}` : `Cleaning:  unknown`,
      priced ? `Total:     ${rand(q.total)}` : `Total:     to be quoted`,
      ``,
      `Phone:     ${form.elements.phone.value || "not given"}`,
      ``,
      `Their note: ${form.elements.note.value || "none"}`,
    ].join("\n"));

    button.disabled = true;
    button.textContent = "Sending\u2026";
    formNote(note, "working", "Sending\u2026");

    try {
      const res = await fetch("api/contact.php", { method: "POST", body });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok) {
        form.reset();
        formNote(note, "good",
          "Booking request sent. We will check the dates are free and come back to you with a payment link, usually the same day.");
      } else {
        formNote(note, "bad", data.error
          ? data.error
          : `That did not send (HTTP ${res.status}).` + FALLBACK);
      }
    } catch (err) {
      formNote(note, "bad",
        "That did not send — the server could not be reached." + FALLBACK);
    } finally {
      button.disabled = false;
      button.textContent = label;
    }
  });
}


/* ---------- the journal ----------
   The posts are the writing from the old WordPress site, carried across with
   their own words intact. blog.json holds them; nothing here rewrites them. */

const MONTHS = ["January", "February", "March", "April", "May", "June",
                "July", "August", "September", "October", "November", "December"];

function niceDate(iso) {
  const [y, m, d] = String(iso).split("-").map(Number);
  if (!y || !m || !d) return "";
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

function postCard(post) {
  const img = post.hero
    ? `<img src="${post.hero}" alt="" loading="lazy" decoding="async">`
    : `<span class="post-card-blank" aria-hidden="true"></span>`;
  return `<a class="post-card" href="post.html?slug=${encodeURIComponent(post.slug)}">
    <div class="post-card-media">${img}</div>
    <div class="post-card-body">
      <span class="label">${niceDate(post.date)}</span>
      <h3>${post.title}</h3>
      <p>${post.excerpt}</p>
      <span class="card-go">Read it &rarr;</span>
    </div>
  </a>`;
}

async function loadPosts() {
  const res = await fetch(dataUrl("assets/blog.json"));
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()).posts || [];
}

function journalError(target, err) {
  target.innerHTML = `<div class="empty"><strong>Could not load the journal.</strong>
    assets/blog.json did not load (${String(err.message)}). If you are opening this
    file straight off your hard drive, browsers block that &mdash; upload it to the
    server, or run a local web server.</div>`;
}

async function bootJournal() {
  const grid = document.getElementById("journal");
  if (!grid) return;
  try {
    const posts = await loadPosts();
    grid.innerHTML = posts.map(postCard).join("");
  } catch (err) {
    journalError(grid, err);
  }
}

async function bootPost() {
  const body = document.getElementById("p-body");
  if (!body) return;

  let posts;
  try {
    posts = await loadPosts();
  } catch (err) {
    journalError(body, err);
    return;
  }

  const slug = new URLSearchParams(location.search).get("slug");
  const post = posts.find((x) => x.slug === slug) || posts[0];
  if (!post) {
    journalError(body, new Error("no posts"));
    return;
  }

  document.title = `${post.title} — Express BNB`;
  document.getElementById("p-title").textContent = post.title;
  document.getElementById("p-date").textContent = niceDate(post.date);
  body.innerHTML = post.body;

  const photo = document.getElementById("p-photo");
  if (post.hero) {
    photo.src = post.hero;
    photo.alt = post.title;
  } else {
    // No photograph: drop the image rather than leave a broken one, and let
    // the hero fall back to its own dark ground.
    photo.remove();
    document.getElementById("post-hero")?.classList.add("post-hero--plain");
  }

  const more = document.getElementById("p-more");
  if (more) {
    const rest = posts.filter((x) => x.slug !== post.slug).slice(0, 3);
    if (rest.length === 0) more.closest(".more")?.remove();
    else more.innerHTML = rest.map(postCard).join("");
  }
}

/* ---------- the forms ----------
   Both post to the PHP in api/. The page never claims a message was sent
   until the server says it was. */

function formNote(el, kind, text) {
  el.className = `form-note form-note--${kind}`;
  el.textContent = text;
}

function wireForm(formId, noteId, endpoint, sentMessage) {
  const form = document.getElementById(formId);
  if (!form) return;
  const note = document.getElementById(noteId);
  // However a send fails, the person is still trying to reach us. Every
  // failure message has to end with a way through.
  const FALLBACK = " WhatsApp us on +27 50 216-1423 and we will pick it up there.";
  const button = form.querySelector('button[type="submit"]');
  const buttonText = button.textContent;

  form.addEventListener("submit", async (e) => {
    e.preventDefault();

    // Let the browser name the first bad field rather than inventing our own
    // message for something it already explains well.
    if (!form.checkValidity()) {
      form.reportValidity();
      return;
    }

    button.disabled = true;
    button.textContent = "Sending\u2026";
    formNote(note, "working", "Sending\u2026");

    try {
      const res = await fetch(endpoint, { method: "POST", body: new FormData(form) });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok) {
        form.reset();
        formNote(note, "good", sentMessage);
      } else {
        // A 4xx with a message is the server telling the person what to fix,
        // so it stands on its own. Anything else is our fault, not theirs.
        formNote(note, "bad", data.error
          ? data.error
          : `That did not send (HTTP ${res.status}).` + FALLBACK);
      }
    } catch (err) {
      formNote(note, "bad",
        "That did not send — the server could not be reached." + FALLBACK);
    } finally {
      button.disabled = false;
      button.textContent = buttonText;
    }
  });
}

/* ---------- boot ---------- */

/**
 * Data files are fetched with the build's fingerprint on the URL. Without it
 * a browser keeps serving the copy it already has, and the page quietly
 * disagrees with itself: 55 cards baked into the HTML, 5 in the data behind
 * them, and the grid collapsing the first time anyone filters.
 */
function dataUrl(path) {
  const v = document.documentElement.dataset.build;
  return v ? `${path}?v=${v}` : path;
}

async function boot() {
  // Only the collection and the listing pages need the inventory. The journal
  // and the forms should not pay for a fetch they never read.
  if (!document.getElementById("grid") && !document.getElementById("d-cert")) return;

  let data;
  try {
    const res = await fetch(dataUrl("assets/data.json"));
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    data = await res.json();
  } catch (err) {
    const target = document.getElementById("grid") || document.getElementById("d-cert");
    if (target) {
      target.innerHTML = `<div class="empty"><strong>Could not load the listings.</strong>
        assets/data.json did not load (${String(err.message)}). If you are opening this
        file straight off your hard drive, browsers block that — upload it to the server,
        or run a local web server.</div>`;
    }
    return;
  }

  const hero = document.getElementById("hero-img");
  if (hero && data.hero && !hero.getAttribute("src")) hero.src = data.hero;

  // The category strip. Each one sets the filters a guest would otherwise have
  // to find and tick, which is the whole reason Airbnb's version works.
  const cats = document.querySelectorAll(".cat");
  const CATS = {
    all:    {},
    proven: { verifiedOnly: true, minBackupScope: "essentials" },
    whole:  { minBackupScope: "whole_property" },
    wfh:    { routerOnBackup: true, minFibre: "100" },
    coast:  { suburbs: ["Ballito", "Umhlanga", "V&A Waterfront"] },
    bush:   { suburbs: ["Northern Drakensberg"] },
    secure: { armedResponse: true },
  };
  const setIf = (id, value) => { const el = document.getElementById(id); if (el) el.value = value; };
  const tick  = (id, on) => { const el = document.getElementById(id); if (el) el.checked = on; };

  cats.forEach((btn) => btn.addEventListener("click", () => {
    cats.forEach((b) => b.setAttribute("aria-pressed", String(b === btn)));
    const c = CATS[btn.dataset.cat] || {};
    setIf("f-scope", c.minBackupScope || "");
    setIf("f-fibre", c.minFibre || "");
    setIf("f-suburb", "");
    tick("f-router", !!c.routerOnBackup);
    tick("f-armed", !!c.armedResponse);
    tick("f-verified", !!c.verifiedOnly);
    // A region is a list of suburbs, which the suburb box cannot express,
    // so it is carried separately and read by the filter.
    activeSuburbs = c.suburbs || null;
    render(data);
    document.getElementById("collection")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }));

  document.querySelectorAll(".dest").forEach((a) => a.addEventListener("click", () => {
    setIf("f-suburb", a.dataset.dest === "Cape Town" ? "" : a.dataset.dest);
    activeSuburbs = a.dataset.dest === "Cape Town" ? ["Green Point", "V&A Waterfront"] : null;
    cats.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.cat === "all")));
    render(data);
  }));

  const grid = document.getElementById("grid");
  if (grid) {
    document.getElementById("search").addEventListener("submit", (e) => {
      e.preventDefault();
      // A typed search replaces a category's region, rather than intersecting
      // with it — otherwise "Ballito" inside "Mountains" returns nothing and
      // looks broken.
      activeSuburbs = null;
      cats.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.cat === "all")));
      render(data);
    });
    document.querySelectorAll(".filters input, .filters select, #f-sort").forEach((el) =>
      el.addEventListener("change", () => render(data)),
    );
    // Built by tools/prerender.mjs, from this same cardFor. Keeping it means
    // the visitor's first paint survives, instead of being replaced by an
    // identical one a moment later.
    if (!grid.querySelector(".card-slot")) render(data);
  }

  // The verticals. Each tab carries its own count, because a tab that turns
  // out to hold one thing is worth knowing about before you press it.
  const vtabs = document.querySelectorAll(".vtab");
  if (vtabs.length) {
    const tally = data.listings.reduce((acc, l) => {
      const v = l.vertical || "rental";
      acc[v] = (acc[v] || 0) + 1;
      return acc;
    }, {});
    vtabs.forEach((btn) => {
      const v = btn.dataset.vertical;
      const n = v === "all" ? data.listings.length : (tally[v] || 0);
      btn.querySelector(".vtab-n").textContent = n;
      // A vertical with nothing in it is not a choice, so it is not offered.
      if (n === 0) btn.hidden = true;

      btn.addEventListener("click", () => {
        vtabs.forEach((b) => b.setAttribute("aria-pressed", String(b === btn)));
        activeVertical = v === "all" ? null : v;
        // A vertical is a wider choice than a category, so it clears the
        // narrower filters rather than stacking on top of them.
        activeSuburbs = null;
        document.querySelectorAll(".cat").forEach((c) =>
          c.setAttribute("aria-pressed", String(c.dataset.cat === "all")));
        render(data);
        document.getElementById("collection")?.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    });
  }

  // Prerendered cards were built without access to this browser's storage,
  // so the saved ones are marked now rather than being wrong until a render.
  saved.forEach((id) => document.querySelectorAll(`.heart[data-save="${id}"]`)
    .forEach((b) => b.setAttribute("aria-pressed", "true")));

  // Delegated, because the grid is rebuilt on every filter change.
  document.addEventListener("click", (e) => {
    const btn = e.target.closest(".heart");
    if (!btn) return;
    e.preventDefault();
    const on = btn.getAttribute("aria-pressed") !== "true";
    btn.setAttribute("aria-pressed", String(on));
    toggleSaved(btn.dataset.save, on);
    document.querySelectorAll(`.heart[data-save="${btn.dataset.save}"]`)
      .forEach((b) => b.setAttribute("aria-pressed", String(on)));
  });

  renderRail(data);

  if (document.getElementById("d-cert")) renderDetail(data);
}

boot();
bootJournal();
bootPost();
wireForm("contact-form", "contact-note", "api/contact.php",
  "Thank you — that is in our inbox. We usually reply the same day.");
wireForm("submit-form", "submit-note", "api/submit.php",
  "Received. We read every submission ourselves and will come back to you about evidence for the claims you have made.");
