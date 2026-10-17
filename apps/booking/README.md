# booking

The ExpressBNB booking engine: holds, payments, confirmation, payouts.

**This package is a library, and it is inert as it stands.** Nothing in it listens
on a port or runs on a schedule. It does nothing until something else:

1. mounts `handleWebhook` at a URL Paystack can reach, and
2. runs the two jobs, `expireStaleHolds` (every minute) and `reconcileStaleHolds`
   (every ten minutes).

Neither is built here. The process host belongs to the next subsystem.

## The money path

- **Entry: `createPayment(bookingId)`** in `src/domain/booking.ts`. Takes a
  `held` booking, records a `pending` payment for the booking's own
  `total_cents` (the amount is never an argument), and returns the Paystack
  checkout URL.
- **Exit: `handleWebhook(rawBody, signature)`** in `src/payments/webhook.ts`.
  Verifies Paystack's signature, then confirms the booking and writes the host
  payout on `charge.success`, or cancels the hold and frees the dates on
  `charge.failed`. It must be given the exact raw request body, not re-serialised
  JSON, or the signature check fails.

## What happens if the jobs do not run

An abandoned checkout blocks those nights for ever, and nobody is told. A hold is
only released by `expireStaleHolds`; without it, a guest who closes the tab leaves
the dates unbookable indefinitely. Likewise, if a Paystack webhook is lost,
`reconcileStaleHolds` is the only thing that notices a guest who paid and was
never confirmed.

## Running it locally

```
npm run demo       # walk the whole engine and watch it work
npm test           # needs a disposable Postgres, see tests/guard.ts
npm run typecheck
npm run jobs       # LOCAL USE ONLY
```

`npm run demo` (`src/demo.ts`) is the quickest way to see what this package
actually does: it seeds two listings, searches them, has a host submit evidence,
approves it, shows the badge appear, edits the claim and shows the badge drop,
then quotes, holds, pays and releases a booking. It **wipes the database it
points at** and refuses to run unless the test guard accepts it as disposable.
Paystack is never called.

`npm run jobs` starts a small runner (`src/jobs/run.ts`) for local and
dress-rehearsal use. It is not a production process manager: no supervision, no
restart, and two copies would both run every job.

## Database

`src/db/migrations/0001_initial.sql` is the source of truth. There is no
migration runner yet.

**The migration has been amended in place, because nothing is deployed yet.** An
existing database must be rebuilt, not migrated: it silently lacks the CHECK
constraints added since it was first applied (booking figures add up, a held
booking has `held_until`, the `needs_review` payment status), and tests that
depend on them will fail with no explanation. To rebuild a disposable database
(this destroys all its data; never run it on anything else):

```
psql "$DATABASE_URL" -c "DROP SCHEMA public CASCADE; CREATE SCHEMA public;"
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f src/db/migrations/0001_initial.sql
```
 Do not run `drizzle-kit push`: the Drizzle schema cannot
express the exclusion constraint that prevents double-booking, or any CHECK, and
a push would drop them. `npm run db:push` is wired to refuse.

## Configuration

See `.env.example`.

- `COMMISSION_PERCENT` is 12, confirmed by the owner on 2026-10-17. The market
  clusters at 15%, and ExpressBNB is not VAT registered, so 12% is a true 12%.
- `PAYOUT_WINDOW_DAYS` is 2 days, confirmed by the owner on 2026-10-17.
- `HOLD_MINUTES` is still the spec's default of 15 minutes.
- `RESILIENCE_FRESHNESS_DAYS` is 180, the spec's default, **awaiting the owner's
  confirmation**. It is how long an approved piece of evidence keeps a claim
  `verified`. Raising it re-verifies every stale badge on the site with no new
  evidence, so change it deliberately; lowering it demotes badges to `claimed`
  the moment it takes effect.

Each throws at startup if set to something invalid.
