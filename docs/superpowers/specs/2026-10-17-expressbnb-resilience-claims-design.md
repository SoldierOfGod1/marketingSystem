# ExpressBNB resilience claims — design

**Date:** 2026-10-17
**Status:** awaiting owner review
**Subsystem:** A of two. Subsystem B (the guest-facing site and the process host) is a separate spec.
**Extends:** [2026-10-16-expressbnb-marketplace-design.md](2026-10-16-expressbnb-marketplace-design.md)

## Why this exists

The marketplace spec describes a faithful Airbnb clone with a lower commission. That is
a reason for a **host** to list, and no reason at all for a **guest** to book — and hosts
list where the bookings already are. Without something a guest wants, ExpressBNB has a
chicken-and-egg problem that 12% does not solve.

Every South African asks the same questions before booking a place, and **no platform
lets them search on the answers**: is there backup power, what does it actually carry, and
can I work here when the grid is down. Airbnb, Booking.com and LekkeSlaap bury this in
free-text descriptions, because load shedding is not a global problem. That is precisely
why it is defensible for a local operator and not worth solving for them.

This subsystem makes those facts **structured, filterable, and — where a photograph can
honestly prove it — verified.**

## What success looks like

A guest can search *"Ballito, 4 guests, verified backup power covering the whole
property, fibre on the backup"* and get a trustworthy answer. No competitor can answer
that query at all today.

A host who actually installed an inverter gets a visible advantage over one who only
claims to have done — because otherwise the honest host has no reason to bother, and the
data rots into another ignored checkbox.

## The decision that shapes everything: a claim is not a verification

A host claims "inverter, whole property". A photograph is evidence. The owner approves it.
Six months later the inverter fails, and nothing in the database changes.

So claims and verifications are separate facts with separate lifecycles, and there are
**three display states, not two**:

| State | Meaning | How it must render |
|---|---|---|
| **Verified** | approved evidence exists, and the approval is inside the freshness window | the badge |
| **Claimed** | the host says so; no approved evidence, or the approval has gone stale | **visibly weaker than verified** — "host states", not a badge |
| **Absent** | no claim made | nothing shown; must not read as "no" |

**If a claimed-but-unverified inverter renders identically to a verified one, this
subsystem has failed and we have rebuilt Airbnb's amenity list with different labels.**

## Fields

Chosen by the owner on 2026-10-17 from a longer list. **Water backup (JoJo tank, borehole)
was considered and deliberately excluded** — it can be added later as a fourth claim group
with no change to the design, since the evidence and verification machinery is generic
over claim names.

### Backup power

| Column | Type | Values |
|---|---|---|
| `backup_power_kind` | TEXT, nullable | `none`, `inverter`, `solar`, `generator` |
| `backup_power_scope` | TEXT, nullable | `none`, `essentials`, `whole_property` |
| `backup_power_hours` | INTEGER, nullable | 1–48, the host's estimate at normal use |

`essentials` means lights, plugs and the router. `whole_property` means the geyser and
stove too — the distinction guests actually care about, and the one hosts most often blur.

**`backup_power_hours` can never be marked verified.** A photograph proves an inverter
exists and how it is installed; it cannot prove runtime, which depends on load and on
battery age. It renders as the host's estimate, always, and the schema does not accept
evidence for it. Claiming otherwise would be the first dishonest thing on the site.

### Connectivity

| Column | Type | Values |
|---|---|---|
| `fibre_down_mbps` | INTEGER, nullable | 1–10000 |
| `router_on_backup` | BOOLEAN, nullable | — |

`router_on_backup` is the "can I actually work from here during load shedding" field, and
it is the one the remote-work and semigration market books on. Both are verifiable: a
speed-test screenshot for the line, a photograph of the router on the inverter for the
backup.

### Security

Four nullable booleans: `security_armed_response`, `security_electric_fence`,
`security_gated`, `security_secure_parking`.

**Nullable is load-bearing throughout.** `NULL` means the host never stated it; `false`
means they stated it is absent. Collapsing those into one `false` would make "no electric
fence" indistinguishable from "did not say", and the Absent state above would be
unimplementable.

## Evidence and approval

```
property_evidence
  id            TEXT PRIMARY KEY
  property_id   TEXT NOT NULL REFERENCES properties(id) ON DELETE CASCADE
  claim         TEXT NOT NULL      -- which claim this supports; CHECK against the known set
  file_key      TEXT NOT NULL      -- an opaque reference, not a URL
  note          TEXT
  status        TEXT NOT NULL      -- pending | approved | rejected | superseded
  submitted_at  TIMESTAMPTZ NOT NULL DEFAULT now()
  reviewed_at   TIMESTAMPTZ
  reviewed_by   TEXT
  reject_reason TEXT
```

`claim` is CHECK-constrained to the verifiable claim names only — so
`backup_power_hours` cannot have evidence attached, enforced by the database rather than
by a comment.

Invariants the schema enforces:

- a row is `pending` with no `reviewed_at`, or `approved`/`rejected`/`superseded` **with** one
- a `rejected` row must carry a `reject_reason`, so a host can be told what to fix
- `ON DELETE CASCADE`, because evidence for a deleted property is meaningless

### This subsystem does not accept file uploads

`file_key` is an opaque reference. Storing the bytes needs an HTTP layer, which does not
exist until subsystem B. Keeping storage out means this subsystem stays a library with no
cloud dependency, testable against a real Postgres like the booking engine — and it means
the approval workflow can be built and tested before any upload UI exists.

## Verification is derived, never stored

A claim is verified when an `approved` evidence row for it exists and
`reviewed_at > now() - RESILIENCE_FRESHNESS_DAYS`.

**This is computed, not denormalised into a column.** A stored `verified` boolean would
drift the moment an approval went stale, and a boolean that silently becomes a lie is the
exact failure this design exists to prevent. It is exposed as a SQL view so search can
filter on it with an index rather than in application code.

`RESILIENCE_FRESHNESS_DAYS` defaults to **180**. Batteries age and equipment fails, so a
verification from two years ago means little; 90 days would be honest but would nag hosts
into ignoring it. **Flagged for the owner's confirmation**, the same way the 12%
commission and the 2-day payout window were.

### Editing a claim destroys its verification

If a host edits `backup_power_scope` from `essentials` to `whole_property`, the approved
photograph proved the old claim and says nothing about the new one. So **editing a claim
moves every `approved` evidence row for that claim to `superseded`, in the same
transaction as the edit**, and the property falls back to Claimed until new evidence is
approved. The row is kept rather than deleted, so there is a record of what was once
proven and when.

Updating a claim to the value it already holds changes nothing — otherwise saving a form
without touching the power fields would silently cost the host their badge.

Without this, the verified badge is trivially farmable: claim something modest, get it
verified, then edit it upward. This is the single most important rule in the subsystem and
it needs a test of its own.

## Search

`searchProperties(filters)` in `src/domain/search.ts`, returning properties with each
claim's state resolved to verified / claimed / absent.

`backup_power_scope` is ordered `none` < `essentials` < `whole_property`, so a filter for
`essentials` includes whole-property places. The ordering lives in one named map, not
scattered through comparisons.

Filters: suburb, guests, dates available, minimum backup scope, minimum fibre speed,
`router_on_backup`, each security feature, and — the one that makes the whole thing
worth building — **`verifiedOnly`**, which restricts every resilience filter to verified
claims. Without it the honest hosts gain nothing.

Availability reuses the booking engine's existing exclusion-constraint logic rather than
reimplementing date overlap; getting that wrong twice in one codebase is how a double
booking happens.

## Errors

Claim values are validated at the boundary and rejected with a message naming the field
and the allowed values, following `StayError` and `QuoteError`. An out-of-range
`backup_power_hours`, an unknown `backup_power_kind`, evidence against an unverifiable
claim, and approving an already-reviewed evidence row are each a named error, not a
silent no-op — the booking engine's reviews repeatedly found silent branches to be the
expensive kind of bug.

## Testing

As the booking engine: real disposable Postgres, no database mocks, TDD, and the guard
that refuses a non-disposable database. The cases that must exist:

1. a rejected evidence row does **not** verify its claim
2. an approval older than the freshness window does **not** verify its claim
3. **editing a claim supersedes its approved evidence** and drops the badge
4. editing a claim to the value it already holds leaves the badge intact
5. evidence against `backup_power_hours` is refused by the database
6. `verifiedOnly` excludes a property whose claim is merely claimed
7. `NULL` and `false` are distinguishable end to end — absent never renders as "no"
8. a claim with no evidence renders Claimed, not Verified and not Absent

## Out of scope

- **File upload and storage** — subsystem B, which has an HTTP layer
- **The visual identity and the badge's appearance** — subsystem B; this spec fixes only
  that the three states must be visually distinct
- **Guest confirmation after a stay** — a good second verification mechanism, but it needs
  booking volume to mean anything, so it is not a launch feature
- **In-person verification** — considered; a real moat precisely because it does not
  scale, and worth revisiting as a premium tier once listing numbers justify it
- **Water backup** — deliberately excluded above
- **Host self-service editing UI** — subsystem B
