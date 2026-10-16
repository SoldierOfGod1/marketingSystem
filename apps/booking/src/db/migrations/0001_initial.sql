-- src/db/migrations/0001_initial.sql
BEGIN;  -- all-or-nothing: a mid-way failure must not leave a half-applied schema

CREATE EXTENSION IF NOT EXISTS btree_gist;  -- needed to mix = and && in one constraint

CREATE TABLE hosts (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  email       TEXT NOT NULL,
  phone       TEXT,
  bank_name   TEXT,
  bank_account TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE properties (
  id              TEXT PRIMARY KEY,
  host_id         TEXT NOT NULL REFERENCES hosts(id),
  name            TEXT NOT NULL,
  suburb          TEXT NOT NULL,
  base_rate_cents INTEGER NOT NULL CHECK (base_rate_cents > 0),
  cleaning_fee_cents INTEGER NOT NULL DEFAULT 0 CHECK (cleaning_fee_cents >= 0),
  min_nights      INTEGER NOT NULL DEFAULT 1 CHECK (min_nights >= 1),
  max_guests      INTEGER NOT NULL CHECK (max_guests >= 1),
  active          BOOLEAN NOT NULL DEFAULT true,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Seasonal overrides. A night is priced by the most specific row covering it.
CREATE TABLE property_rates (
  id          TEXT PRIMARY KEY,
  property_id TEXT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  starts_on   DATE NOT NULL,
  ends_on     DATE NOT NULL,
  rate_cents  INTEGER NOT NULL CHECK (rate_cents > 0),
  min_nights  INTEGER,
  CHECK (ends_on > starts_on)
);

CREATE TABLE bookings (
  id            TEXT PRIMARY KEY,
  property_id   TEXT NOT NULL REFERENCES properties(id),
  guest_name    TEXT NOT NULL,
  guest_email   TEXT NOT NULL,
  guest_phone   TEXT NOT NULL,
  check_in      DATE NOT NULL,
  check_out     DATE NOT NULL,
  guests        INTEGER NOT NULL CHECK (guests >= 1),
  nightly_cents INTEGER NOT NULL DEFAULT 0,
  fees_cents    INTEGER NOT NULL DEFAULT 0,
  total_cents   INTEGER NOT NULL CHECK (total_cents >= 0),
  status        TEXT NOT NULL CHECK (status IN
                  ('held','confirmed','checked_in','completed','expired','cancelled','refunded')),
  held_until    TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (check_out > check_in),
  -- A booking's own figures must agree: the total is what Paystack charges.
  CHECK (nightly_cents + fees_cents = total_cents),
  -- expire-holds.ts matches held_until < now, so a hold with no expiry could never be released.
  CHECK (status <> 'held' OR held_until IS NOT NULL)
);

-- The whole reason this is a relational database.
-- '[)' : check-out day is free, so a guest may arrive the day another leaves.
ALTER TABLE bookings ADD CONSTRAINT no_overlap
  EXCLUDE USING gist (
    property_id WITH =,
    daterange(check_in, check_out, '[)') WITH &&
  ) WHERE (status IN ('held','confirmed','checked_in'));

CREATE INDEX bookings_property_dates ON bookings (property_id, check_in, check_out);
CREATE INDEX bookings_held ON bookings (held_until) WHERE status = 'held';

CREATE TABLE payments (
  id           TEXT PRIMARY KEY,
  booking_id   TEXT NOT NULL REFERENCES bookings(id),
  reference    TEXT NOT NULL UNIQUE,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  -- needs_review: a payment the system cannot resolve by itself (amounts disagree); it leaves
  -- every automated job's work set and waits for a person.
  status       TEXT NOT NULL CHECK (status IN ('pending','paid','failed','refunded','needs_review')),
  paid_at      TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE payouts (
  id               TEXT PRIMARY KEY,
  booking_id       TEXT NOT NULL REFERENCES bookings(id) UNIQUE,
  host_id          TEXT NOT NULL REFERENCES hosts(id),
  gross_cents      INTEGER NOT NULL,
  commission_cents INTEGER NOT NULL,
  net_cents        INTEGER NOT NULL,
  status           TEXT NOT NULL CHECK (status IN ('due','paid','reversed')),
  due_after        DATE NOT NULL,
  paid_at          TIMESTAMPTZ,
  reference        TEXT,
  CHECK (gross_cents = commission_cents + net_cents)
);

-- Paystack retries. This table is what makes a retry harmless.
CREATE TABLE webhook_events (
  event_id     TEXT PRIMARY KEY,
  kind         TEXT NOT NULL,
  received_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMIT;
