# ExpressBNB — a marketplace of our own

Design, 2026-10-16. Branch: `feat/multi-business-platform`.

Replace the WordPress/Traveler site with a custom booking marketplace that takes
bookings and payments properly, keeps ExpressBNB's existing look, and belongs to
us rather than to a theme vendor.

---

## Why we are doing this

The current site cannot take bookings and payments properly. That is the whole
driver, and the likely cause is structural rather than a bug: the site runs the
`vina-stripe` plugin, and Stripe does not appear to serve South African
businesses for this. Multiple sources say a ZA-registered business cannot create
a Stripe Connect account for ZAR payouts, and Stripe's own country list places
South Africa in its "extended network" rather than among supported countries,
pointing SA businesses at Paystack.

**This must be confirmed before build starts.** The sources are comparison
articles that disagree with each other in places, not Stripe's own
documentation. If Stripe does work, the payment provider choice reopens; nothing
else in this design changes.

### What is wrong today, measured

Audited 2026-10-16 with `tools/audit-site.py`, three loads at 390px:

| | Result |
|---|---|
| First content | 2 100 ms (runs: 7 259, 2 100, 1 993) |
| Page weight | 4 651 KB — about R0.38 of prepaid data per visit |
| Requests | 48 scripts, 46 stylesheets |
| Tap targets under 44px | 44 |
| Tap-to-call links | 0 |

A travel site where half the visitors are on a phone, with no way to tap and
call, that costs a third of a rand to open.

Separately, and urgently: a NovaVida upload landed in ExpressBNB's `public_html`,
so every page except the homepage currently serves NovaVida's website. That is a
live incident, not part of this project, and it is fixed by deleting the NovaVida
files and restoring the WordPress `.htaccess` saved at
`businesses/expressbnb/.htaccess`.

## Decisions taken

| Decision | Choice | Why |
|---|---|---|
| Build or fix | **Build new** | Owner's decision, taken with the alternative on the table: the Traveler theme already provides the Airbnb feature set, and fixing it would have been weeks rather than months |
| Money flow | **Merchant of record** — guest pays ExpressBNB, ExpressBNB pays hosts | Simplest to build, works with any SA gateway, no host bank onboarding before a property can go live |
| Cutover | **Full replacement, single switch** | Owner's decision. The dress rehearsal below is what makes it survivable |
| Design | **Keep ExpressBNB's existing look** | Airbnb's functionality, not Airbnb's appearance |
| Stack | **One Next.js application** | One codebase, one deploy, server-rendered listings so search engines can read them |

## Scope: eight subsystems, built in order

"Works like Airbnb" is eight independent pieces. Specifying all eight at once
produces a document nobody can build from.

| # | Subsystem | In this spec |
|---|---|---|
| 1 | **Availability, booking and payments** | **Yes — this is the first build** |
| 2 | Listings and photos | Enough to support booking; full host editing later |
| 3 | Search and discovery | Enough to find a property; ranking and filters later |
| 4 | Host accounts and self-service listing | No — own spec |
| 5 | Reviews | No — own spec |
| 6 | Guest ↔ host messaging | No — own spec |
| 7 | Admin and operations | Minimal: confirm listings, see payouts |
| 8 | Migration and cutover | **Yes — it gates go-live** |

---

## Stack

| | Choice | Why |
|---|---|---|
| Application | Next.js (App Router), TypeScript | Pages and API in one codebase; server-rendered listings |
| Database | Postgres, managed | Bookings need real transactions |
| Queries | Drizzle | Type-safe SQL, plain migrations, readable output when a booking goes wrong at 23:00 |
| Payments | Paystack | ZAR, cards, EFT, Capitec Pay, next-day settlement |
| Photos | Cloudflare R2 | Listing photos are the product |
| Email | Resend or Postmark | Booking confirmations must arrive. Not cPanel mail |
| Hosting | Railway or Fly | ~R200–500/month. **The current cPanel hosting cannot run this** |

## Data model

Seven tables for the first subsystem.

```
hosts            people who own properties
properties       one per place, owned by a host
property_rates   base rate, seasonal overrides, minimum nights
blocked_dates    blocked by the owner, or by a booking
bookings         guest, property, dates, guests, totals, status
payments         Paystack reference, amount, status
payouts          what we owe each host, and whether it is paid
```

**All money is integer cents, ZAR.** `0.1 + 0.2 !== 0.3` in JavaScript. Rates,
fees, totals, commission and payouts are stored and calculated in cents and
formatted only for display. This is the difference between a payout ledger that
balances and one that does not.

### Double bookings are prevented by the database, not by code

```sql
ALTER TABLE bookings ADD CONSTRAINT no_overlap
  EXCLUDE USING gist (
    property_id WITH =,
    daterange(check_in, check_out, '[)') WITH &&
  ) WHERE (status IN ('held','confirmed'));
```

Two guests pressing "book" on the same cottage two seconds apart is not rare — it
is what happens the week you get busy. Checking availability in application code
and then inserting cannot prevent it, because the check and the insert are not
atomic. Postgres refuses the second booking itself, so the race condition does
not exist to be got wrong.

The `'[)'` bracket is load-bearing: check-out day is not occupied, so a guest can
check in the day another leaves. Get it wrong and every turnover loses a night.

### Booking status

```
held (15 min) → confirmed → checked_in → completed
              ↘ expired / cancelled / refunded
```

---

## The booking flow

```
Search → Listing → Dates & guests → Your details → Pay → Confirmed
```

**Search.** Destination, dates, guests. Dates optional — people browse before
deciding. Results show the price for their dates if given, "from R850" if not.
Never a nightly rate that becomes a different number at checkout.

**Listing.** Photos, description, what is included, house rules, and a calendar
showing what is genuinely free. Booking panel follows on desktop, fixed to the
bottom on mobile.

**Dates and guests.** Full breakdown immediately — nightly rate, nights,
cleaning fee, total. No fee appears later that was not on this screen.

**Your details.** Name, email, phone. **No account required.** An account is
offered after booking, never before.

**Pay.** Paystack, with the hold already running.

**Confirmed.** Reference, what happens next, host contact details released,
email sent immediately.

### The hold

At payment the dates are written `status: held` with a 15-minute expiry. The
exclusion constraint means Postgres refuses any overlapping booking while it
lives.

| Outcome | Result |
|---|---|
| Payment succeeds | `held → confirmed`, emails sent |
| Payment fails | `held → cancelled` at once, dates released |
| Guest walks away | Expires after 15 minutes, swept by a job running every minute |

Without the hold, two people pay for the same weekend. Without the expiry, an
abandoned checkout blocks a weekend until someone notices.

### When it goes wrong

| Failure | Behaviour |
|---|---|
| Dates taken while they were deciding | Told before paying, with the nearest free dates already loaded. Losing a booking is survivable; taking money for a room that is gone is not |
| Payment fails | Dates released, they stay on the page and retry without re-entering anything |
| Paystack is down | Booking stays `held`, guest told plainly, owner alerted. The hold outlives a short outage |
| **Payment succeeded, webhook never arrived** | A reconciliation job polls Paystack for any `held` booking older than 20 minutes and confirms it if the money landed. Without this we take money and show a failure |

---

## Payments and payouts

```
1. Guest clicks Pay
2. Server recalculates the total from the database
3. Server creates a Paystack transaction, stores the reference
4. Guest pays on Paystack
5. Paystack calls our webhook
6. We verify the signature, then confirm
7. Emails to guest and host
```

**Step 2.** If the amount comes from the browser, someone edits it in devtools
and books the penthouse for R1. The browser sends a booking id; the server
decides what it costs.

**Step 6 is a security boundary.** Anyone can POST to a webhook URL. Paystack
signs every call with HMAC-SHA512 using the secret key, and we verify before
believing any of it. An unverified webhook lets a stranger mark any booking paid.

**Idempotency.** Webhooks are retried and arrive twice. Every event is recorded
by its Paystack event id and ignored if already seen, or a retry double-confirms
a booking or double-credits a payout.

### Payout ledger

```
payouts
  booking_id, host_id
  gross_cents       what the guest paid
  commission_cents  our cut
  net_cents         what the host gets
  status            due → paid
  paid_at, reference  the EFT reference
  due_after         check-in plus the agreed window
```

A row is written the moment a booking is confirmed. A screen shows what is due
this week; payment is by EFT and marked paid with its reference. Manual on
purpose — automating payouts before there is volume is building a bank nobody
needs.

What this gives that a spreadsheet does not: at any moment, the answer to "how
much of the money in my account is actually mine?"

### Refunds

Through Paystack's API against the original transaction, never as a fresh EFT —
otherwise gateway records and bank records diverge and reconciliation becomes
archaeology. A refund writes a row and reverses the payout if unpaid, or flags it
if already paid.

### Holding guest money

Being merchant of record means part of the bank balance belongs to other people.
That is normal for a marketplace and it is the chosen model, with two practical
consequences: the number must be known at all times, which the ledger provides,
and spending it is spending someone else's money.

**Not legal advice.** Worth a short conversation with an accountant about how to
hold and account for it before the first booking.

---

## Commercial terms — DEFAULTS, NOT YET CONFIRMED

The owner asked for sensible defaults rather than leaving these open. They are
set from market rates, not invented, but **both must be confirmed before launch**
because they bind ExpressBNB to hosts and guests.

**Commission: 12%, taken from the host, nothing added to the guest.**
Booking.com takes 15–18% from hosts. Airbnb takes roughly 3% from hosts plus
about 14% from guests. 12% all-in from the host is below both and simple to
explain, which is the pitch against them.

**Cancellation: free until 7 days before check-in; 50% refund until 48 hours;
non-refundable inside 48 hours.** The middle of the three policies Airbnb
offers. Stricter rules for December are a per-listing override.

These drive refund logic, email wording and the listing page, so changing them
later is a code change, not a settings change.

---

## Motion

Decided with the `animate` skill's gate. Recorded here so it is built right
rather than retrofitted.

**Not animated, deliberately:** header on scroll, page transitions between
listings, the price updating as dates change (data being read must not move),
and card hover beyond `scale(1.02)` gated behind `(hover: hover)`.

| Element | Purpose | Implementation |
|---|---|---|
| Search results appearing | Preventing a jarring change | `opacity` + `translateY(8px)`, 200ms `cubic-bezier(0.23, 1, 0.32, 1)`, 40ms stagger over the first eight. CSS animation — it runs off the main thread while images load |
| Date picker opening | Spatial consistency | `transform-origin` at the trigger, `scale(0.96)` + `opacity: 0`, 180ms ease-out. Never `scale(0)` |
| Selecting dates | Feedback, near-imperceptible | Background colour only, 120ms. **No movement** — this fires thirty times in one calendar |
| 15-minute hold | State indication | Linear progress bar, `linear` easing because it represents real elapsed time. Amber under two minutes |
| Payment confirmed | Delight — the only place it is earned | Spring, `{ duration: 0.5, bounce: 0.2 }`. Once per booking, after someone has spent R4 000 |

Every one ships with a `prefers-reduced-motion` variant that keeps opacity and
drops movement.

---

## Migration and cutover

| Must move | Risk if it does not |
|---|---|
| Listings, photos, rates, rules | No product |
| **Future bookings** | A guest arrives somewhere nobody expects them. This one ends a business |
| Hosts and their properties | Nobody can be paid |
| Past bookings | Lost history, lost repeat guests |
| URLs | Every indexed page 404s and the ranking resets |

Every old URL gets a 301 to its new equivalent. Those without one go to the
nearest sensible page, never the homepage.

### Sequence

**Weeks before — dress rehearsal.** Import the entire WordPress database into
the new system. Not a sample. Count listings and bookings, compare against
WordPress. Every mismatch is a bug found now rather than on the night.

**Day before — freeze.** No new bookings on WordPress; notice posted. A booking
taken mid-migration exists in one system only.

**Cutover night.**
1. Final export
2. Import, verify counts match exactly
3. Spot-check ten bookings by hand — dates, guest, amount
4. Switch the domain
5. Redirect map live
6. Test end to end: search, book, pay, refund, email — with a real card for a R5 booking, then refunded
7. **Go or no-go.** Go only if every step passed

**Week after.** WordPress stays running untouched on a subdomain, database
backed up.

### Rollback

**A DNS change, under ten minutes**, which works only because WordPress is still
there intact. Decision rule: if bookings are not completing two hours after
cutover and the cause is not obvious, roll back and retry next week.

Bookings taken on the new system in those hours cannot be rolled back — they are
exported and entered into WordPress by hand. At two hours of traffic that is a
handful, and worth the safety.

### The condition that makes a single cutover safe

The dress rehearsal. A full import, verified against WordPress, weeks before
anything switches. **If the rehearsal shows the data will not come across
cleanly, the right answer is to run both systems for a fortnight instead**, and
that call gets made then rather than on the night.

---

## Out of scope

| Excluded | Why |
|---|---|
| Host self-service listing | Own spec. Owner loads listings for the first version |
| Reviews | Own spec. Needs bookings to exist first |
| Guest ↔ host messaging | Own spec. Email and phone suffice initially |
| Automated payouts | Manual EFT until volume justifies it |
| Tours and activities | The current theme has them; booking accommodation is the first problem |
| Multi-currency | ZAR only for v1. USD and EUR are a pricing question, not a display one |
| ExpressBNB marketing and host recruitment | Separate work, blocked on the live site being restored |

## Risks

| Risk | Severity | Mitigation |
|---|---|---|
| Stripe actually does work in SA, so the premise is wrong | High | Confirm with Stripe and Paystack before build. Nothing else changes |
| Single cutover fails | High | Dress rehearsal, go/no-go checklist, ten-minute DNS rollback |
| Future bookings lost in migration | Critical | Counted and spot-checked twice; freeze before cutover |
| SEO lost | High | 301 map for every indexed URL, checked after cutover |
| Double booking | Critical | Database-level exclusion constraint, not application logic |
| Webhook missed, money taken, booking not confirmed | High | Reconciliation job polling Paystack for stale holds |
| Commission or cancellation defaults are wrong | Medium | Confirm before launch; they are in code, not settings |
| Owner is holding guest money without accounting for it | Medium | Payout ledger gives the number; accountant conversation before first booking |

## Open questions

| Question | Blocks |
|---|---|
| Does Stripe genuinely refuse ZA businesses? | Payment provider choice |
| How many live listings and future bookings exist? | Migration effort, and whether a single cutover is realistic |
| Confirm 12% commission | Payout calculations, host conversations |
| Confirm the cancellation policy | Refund logic, emails, listing page |
| Who holds the hosting account and the domain? | Cutover night access |
