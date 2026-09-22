# NovaVida — First Paying Clients

Design, 2026-09-22. Branch: `feat/multi-business-platform`.

The goal is not a better marketing platform. The goal is the first R3 500 in the
bank, and a repeatable way to earn the second. Everything here is chosen for
that, and anything that does not move it is deliberately out of scope.

---

## Where we actually are

| Claim | Reality on 2026-09-22 |
|---|---|
| "Landing page ready to launch the R3 500 offer" | Built at `public/website-design/index.html` (20 KB). **Not on the server.** `https://novavidabusinesssolutions.co.za/website-design/` returns the 2 153-byte SPA shell — the `.htaccess` fallback, because the directory does not exist on the host |
| The live site | Serves `<div id="root"></div>`. Crawlers and link scrapers see nothing |
| `og:url` | `https://novavida.co.za` — a domain the business does not use |
| Landing page tracking | `G-XXXXXXXXXX` and an unset Meta pixel. Measures nothing |
| The 2026-09-18 Facebook launch post | Live, and pointing at a page that does not exist |
| Proof of work | Three sites the owner owns. No clients, no case studies, no testimonials |

So the reason no money has arrived is not that the offer is wrong or the copy is
weak. The offer has never actually been reachable.

## Constraints that shaped every decision

| Constraint | Consequence |
|---|---|
| **R0 advertising budget** | [`businesses/novavida/ads/website-design-launch.md`](../../../businesses/novavida/ads/website-design-launch.md) is shelved, not deleted. Acquisition is outbound and organic |
| **Owner deploys by hand via cPanel** | Work ships as batched ZIPs with exact upload steps, never as a continuous trickle |
| **30 minutes of owner time per day** | The system does the finding, writing and tracking. The owner reads and sends. Nothing in the design asks him to think up a message |
| **Owner approves every outbound message** | Reuses the platform's existing approval gate. No new review surface |
| **No clients to name** | Proof is demonstrated, not claimed. Demo builds and owned sites only |
| **POPIA s69 applies, and NovaVida sells POPIA compliance** | One cold email per business, ever. See below |

## POPIA — the rule that shapes the outreach

POPIA s69 restricts unsolicited electronic direct marketing. South Africa is
unusual in that its definition of a data subject **includes juristic persons**,
so emailing a company is covered, not exempt. s69(2) permits contacting a
non-customer **once**, for the purpose of requesting consent.

This is binding on the design, not advisory:

- **One email per business. No email follow-up sequence.** The day-4 / day-11
  chasers considered earlier are removed.
- Every email identifies the sender by name, business and contact number.
- Every email carries an opt-out line in plain English.
- A reply is consent. After a reply, normal conversation resumes with no limit.
- Suppression is permanent: an opt-out or a bounce blocks that business for good.

A business selling POPIA compliance cannot be seen breaching s69. The
one-shot rule also has a useful side effect — it forces the single email to be
good, which is what the preview page exists to make possible.

---

## Part A — The shopfront

### Static pages beside the SPA, not a rewrite of it

NovaVida runs `HashRouter`, so all 24 pages live under `/#/…` and Google
attributes them to the homepage. Converting to `BrowserRouter` with
prerendering is several days of risk across 24 lazy-loaded routes and earns
nothing in the next month.

Instead: **every page that must rank, preview or sell ships as a real static
file.** The existing `.htaccess` already serves real files before falling
through to the SPA, so a static directory works the moment it is uploaded —
which is exactly how `/website-design/` was already built. The SPA stays as the
company brochure and is left alone.

This is a deliberate trade. It accepts that the SPA's inner pages stay
unindexed, in exchange for shipping a sellable shopfront this week.

### What ships in ZIP 1

| Path | Contents | Status |
|---|---|---|
| `/website-design/` | The approved R3 500 offer page | Exists, needs real GA4 id, then upload |
| `/work/` | Portfolio: ExpressBNB, Dripfontein, NovaVida, plus the four demos | New |
| `/demo/restaurant/` | Five-page demo build, HD imagery | New |
| `/demo/plumber/` | Five-page demo build, HD imagery | New |
| `/demo/salon/` | Five-page demo build, HD imagery | New |
| `/demo/guesthouse/` | Five-page demo build, HD imagery | New |
| `index.html` | `og:url` → `novavidabusinesssolutions.co.za`, `og:image` added, GA4 id set | Patch |

### The demos are the proof

A prospect who runs a restaurant clicks `/demo/restaurant/` and sees their own
trade built properly, at the advertised price, loading fast on a phone. That is
the nearest honest thing to a case study before client one exists.

Rules the demos hold to:

- Each is labelled a **design**, never described as a client or a live business.
- Business names on demos are obviously fictional. No real business is implied
  as a customer.
- No invented testimonials, no invented client logos, no invented statistics.
- Each demo is genuinely five pages and genuinely mobile-first, because it is
  also the specimen of what R3 500 buys. If the demo is better than what gets
  delivered, the demo is a lie.

### Owner tasks in Part A

Both free, roughly ten minutes each, and both block measurement rather than
build:

1. **Create a GA4 property** for `novavidabusinesssolutions.co.za` and send the
   `G-…` id. Until then the landing page cannot attribute a single lead.
2. **Confirm the WhatsApp number.** The ads file uses 087 265 8612; 087 is a VoIP
   range and usually cannot receive WhatsApp. If there is a mobile number that is
   actually answered, that is the number for every call and WhatsApp button.

Neither blocks building. Both block knowing whether it worked.

---

## Part B — The four-business pilot

### Why four and not fifty

Four replies teach more than fifty sends of an unproven message, and under the
one-email rule a burnt prospect is burnt permanently. The pilot is sized so
that a wrong message costs four businesses, not four hundred.

### Target selection

| Criterion | Reason |
|---|---|
| Google Business listing exists, with a phone number | Proves the business is real and trading |
| No website, or a Facebook page serving as one | The problem being solved is present and visible |
| Cape Town metro, inside the suburbs the owner can serve | A local supplier is a reason to choose NovaVida |
| Trade where being findable drives revenue | Restaurants, trades, salons, guesthouses, dentists, attorneys |
| A public business email address | Required, since the channel is email |

Four businesses, four different trades, so the pilot tests four messages rather
than one message four times.

Discovery is research, using public listings. The spec does not depend on a
paid data source; if a Google Places key later becomes available it speeds
sourcing up but changes nothing else.

### The preview page

Each prospect gets `/preview/<slug>/` — a one-page version of their own site:
their name, services inferred from their public listing, their real phone
number, a WhatsApp button, and an HD hero matched to their trade.

Three rules, all load-bearing:

| Rule | Why it is not optional |
|---|---|
| **Licensed or generated imagery only** — never photos taken from their Facebook or listing | A copyright complaint ends the channel |
| **A visible line: "A proposal for \<Business\>, prepared by NovaVida. Not affiliated."** | The page uses their name; a visitor must never mistake it for their official site |
| **`noindex, nofollow` on every preview** | NovaVida must never rank for a prospect's own business name |

Previews come down on request, immediately, no questions.

Because deployment is manual, previews ship as one batch — the pilot's four
together, in ZIP 2 — so the owner uploads once rather than four times.

### The email

Four individually written emails — not one template with the name substituted.
The preview only works as a hook if the email reads like a person looked at
their business, because a person did.

| Element | Rule |
|---|---|
| From | `info@novavidabusinesssolutions.co.za` — domain-matching, which POPIA's identification duty and spam filters both reward |
| Subject | Specific to that business. No "Re:" tricks, no false urgency |
| Body | What was noticed about their business, the link to their preview, the price, one clear next step |
| Price | R3 500 build, R250/month hosting, live in 10 working days — from [`offers.md`](../../../businesses/novavida/offers.md), never re-typed from memory |
| Signature | Owner's name, NovaVida, phone number |
| Opt-out | One plain line: reply STOP and no further contact |
| Follow-up | **None, unless they reply** |

### The queue

Outreach joins the approval queue the platform already has, rather than
becoming a second place to check.

**Schema change — migration `005_outreach.sql`:**

- Extend the `approvals.kind` CHECK constraint to include `outreach`.
- No new table. `approvals` already carries status, `scheduled_for`,
  `decided_at`, `decided_by`, `failure_reason` and `external_ref`.
- The prospect becomes a `contacts` row at stage `lead`, source `outreach`,
  moving to `prospect` on reply and `customer` on payment. `contacts` already
  models exactly this.

**Payload shape for `kind = 'outreach'`:**

| Field | Meaning |
|---|---|
| `business` | Prospect's trading name |
| `trade` | Restaurant, plumber, etc. |
| `suburb` | For the local angle in the copy |
| `email` | Destination address |
| `previewUrl` | Their `/preview/<slug>/` page |
| `subject` | Email subject line |
| `body` | Full email text, exactly as it will send |
| `why` | Why this business was picked — shown to the owner, never sent |
| `contactId` | The `contacts` row |

**The owner's loop:** open the queue, read the email in full, edit or approve,
send, mark sent. The row moves `pending → approved → published`, with
`published_at` as the sent timestamp.

**Suppression** is a `suppressed` tag on the `contacts` row — the `tags TEXT[]`
column already exists. A rejected approval, a STOP reply, or a bounce adds it.
Any business carrying that tag is excluded from every future batch, permanently
and without exception. This is the mechanism the POPIA risk row refers to; it is
not a separate list to keep in sync.

### Sending is manual, by design

`sendgrid.ts` exists, and automatic sending is still the wrong choice here:

- Four emails do not justify warming a domain; a cold domain sending
  automated mail lands in spam and damages the domain's reputation for every
  future email including client work.
- POPIA's one-shot rule means a send is irreversible. A human read before an
  irreversible act is worth more than the thirty seconds it costs.
- The owner asked to approve everything before it goes out.

The system prepares, records and suppresses. The owner sends. If the pilot
works and volume justifies it, automated sending gets its own design.

### What success looks like

| Signal | Reading |
|---|---|
| 0 of 4 reply | The message or the targeting is wrong. Do not scale. Rewrite and pick four more |
| 1–2 reply | Normal. Proceed to a batch of ten |
| A reply asks the price | The preview did its job |
| Someone says yes | Build it, then the first real case study replaces one demo on `/work/` |

Four emails will not produce a statistically meaningful result, and the design
does not pretend otherwise. They exist to find out whether the message is
embarrassing before it reaches fifty inboxes.

---

## Part C — Local SEO, running underneath

Compounding and free, but slow. It runs behind the pilot and is never allowed
to delay it.

| Asset | Scope |
|---|---|
| Suburb pages | **Five, capped:** Durbanville, Bellville, Stellenbosch, Paarl, Cape Town. Each written separately with real local detail |
| Google Business Profile | Owner creates it; content written for him |
| Blog | Three posts, led by *"What a website actually costs in South Africa in 2026"*, built on the SME Rocket survey already cited in `offers.md` |

**Five pages, not thirty.** Near-duplicate suburb pages are doorway pages and
Google demotes the whole set, taking the legitimate pages with them. The cap is
a design decision, not a shortage of ambition.

The cost post is the one asset with a genuine chance of ranking and attracting
links, because it publishes real benchmark numbers that competitors keep
private. It also does sales work: a prospect who reads it arrives already
knowing R3 500 is low.

---

## Out of scope, and why

| Excluded | Reason |
|---|---|
| Paid advertising | R0 budget. The ad file stays ready for the day there is one |
| SPA prerender / BrowserRouter migration | Days of risk, no near-term revenue. Static pages solve the money problem |
| Automated email sending | Domain reputation and POPIA irreversibility |
| WhatsApp outreach automation | Unofficial automation risks the number; the number is worth more |
| Email follow-up sequences | POPIA s69 |
| ExpressBNB | Its revenue is commission on bookings, needing traffic and reviews — a 2–3 month organic build. It gets its own spec once NovaVida has a paying client. Splitting 30 minutes a day across two businesses gets neither done |
| Dripfontein | Same reason, further back in the queue |

---

## Risks

| Risk | Severity | Mitigation |
|---|---|---|
| Prospect objects to their preview | Medium | `noindex`, "not affiliated" line, licensed imagery, removed on request |
| POPIA complaint | High | One email, identified sender, opt-out line, permanent suppression list |
| Domain reputation damaged | Medium | Manual send, four at a time, own domain, no attachments |
| Copyright complaint over imagery | Medium | Generated or licensed imagery only, never the prospect's own photos |
| Suburb pages read as doorway pages | Medium | Capped at five, each genuinely distinct |
| Owner uploads ZIP incorrectly | Low | Exact cPanel steps per ZIP, and the live URL is verified by fetch after upload |
| Demos mistaken for client work | Medium | Labelled as designs, fictional business names, no invented testimonials |
| All four ignore the email | Expected | That is the pilot's purpose. Rewrite before scaling |

---

## Build order

Each step is verified live before the next begins.

1. **Migration 005** — `outreach` added to the `approvals.kind` constraint.
2. **ZIP 1 — the shopfront.** `/website-design/` with a real GA4 id, `/work/`,
   four demos, `index.html` meta patch. Owner uploads. Every URL verified by
   fetch.
3. **Find the four businesses.** Presented to the owner with the reason each was
   picked, before a line of their copy is written.
4. **ZIP 2 — four previews.** Owner uploads. All four URLs verified.
5. **Four emails into the queue**, each linked to its preview and its `contacts`
   row.
6. **Owner reviews, edits, sends.**
7. **Part C** begins only after step 6.

Steps 2 and 4 could merge into one upload if the four businesses are identified
before the shopfront is finished. Fewer manual uploads is better; the order
above is the safe version, not the only one.

## Open items

| Item | Blocks | Owner |
|---|---|---|
| GA4 property id | Attribution — not the build | Owner |
| WhatsApp number confirmation | Call-to-action on every page | Owner |
| Owner's name for email signatures | Sending step 6 | Owner |
| Confirmation that `info@novavidabusinesssolutions.co.za` is monitored daily | Sending step 6 | Owner |
