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
  -- Resilience claims. Every one is NULLABLE and that is load-bearing: NULL
  -- means the host never stated it, false means they stated it is absent.
  -- Collapsing those would make "no electric fence" indistinguishable from
  -- "did not say", and the Absent display state unimplementable.
  backup_power_kind       TEXT CHECK (backup_power_kind IN ('none','inverter','solar','generator')),
  backup_power_scope      TEXT CHECK (backup_power_scope IN ('none','essentials','whole_property')),
  -- The host's estimate at normal use. Never verifiable: see property_evidence.
  backup_power_hours      INTEGER CHECK (backup_power_hours BETWEEN 1 AND 48),
  fibre_down_mbps         INTEGER CHECK (fibre_down_mbps BETWEEN 1 AND 10000),
  router_on_backup        BOOLEAN,
  security_armed_response BOOLEAN,
  security_electric_fence BOOLEAN,
  security_gated          BOOLEAN,
  security_secure_parking BOOLEAN,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- A listing cannot say it has no backup power and also say it has some. No
  -- single field is false; the listing as a whole is incoherent, and a guest
  -- filtering on backup power must not find a place that states it has none.
  -- NULL-safe by construction: if kind is NULL the conjunction is false or
  -- NULL (never true), and an unstated scope or router leaves the OR NULL or
  -- false, so an unstated field stays unconstrained. Only a stated 'none'
  -- beside a stated essentials/whole_property/true can make this true.
  CONSTRAINT backup_power_coherent CHECK (NOT (
    backup_power_kind = 'none'
    AND (backup_power_scope IN ('essentials','whole_property') OR router_on_backup)))
);

-- Case-insensitive suburb search normalises both sides with lower(trim(...)),
-- so the index has to be on that same expression to be usable.
CREATE INDEX idx_properties_suburb ON properties (lower(trim(suburb)));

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

CREATE TABLE property_evidence (
  id            TEXT PRIMARY KEY,
  property_id   TEXT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  -- Only claims a photograph can honestly prove. backup_power_hours is absent
  -- deliberately: a photo shows that an inverter exists and how it is wired,
  -- never how long it lasts. Enforced here so no caller can bypass it.
  claim         TEXT NOT NULL CHECK (claim IN (
                  'backup_power_kind','backup_power_scope','fibre_down_mbps','router_on_backup',
                  'security_armed_response','security_electric_fence',
                  'security_gated','security_secure_parking')),
  -- An opaque reference. This subsystem never receives bytes.
  file_key      TEXT NOT NULL CHECK (length(trim(file_key)) > 0),
  note          TEXT,
  status        TEXT NOT NULL CHECK (status IN ('pending','approved','rejected','superseded')),
  submitted_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  reviewed_at   TIMESTAMPTZ,
  reviewed_by   TEXT,
  reject_reason TEXT,
  -- Pending has no review; everything else has exactly one.
  CHECK ((status = 'pending') = (reviewed_at IS NULL)),
  -- A rejection must say why, or the host cannot fix it.
  CHECK (status <> 'rejected' OR (reject_reason IS NOT NULL AND length(trim(reject_reason)) > 0))
);

CREATE INDEX idx_evidence_property_claim ON property_evidence (property_id, claim, status);

-- The superseding rule: an approval proves a value, so when the value changes
-- the proof no longer applies. Every other load-bearing rule in this feature is
-- a CHECK; this one used to live only in the application's updateClaims, which
-- meant any other writer (a host editing UI in another codebase, a psql
-- correction) left every approval and badge in place for a value nobody proved.
--
-- IS DISTINCT FROM, not <>: 'x' <> NULL is NULL, which is not true, so <> would
-- miss a claim being cleared. backup_power_hours has no branch because it has
-- no evidence rows by construction; a change to it fires nothing.
--
-- Hardened against bypass: the table is schema-qualified and the search_path is
-- pinned on the function, so a client that sets its own search_path cannot make
-- the supersede land in a decoy property_evidence while the real badges stand.
CREATE FUNCTION supersede_changed_claim_evidence() RETURNS trigger
SET search_path = public, pg_temp AS $$
DECLARE
  changed text[] := ARRAY[]::text[];
BEGIN
  IF NEW.backup_power_kind       IS DISTINCT FROM OLD.backup_power_kind       THEN changed := array_append(changed, 'backup_power_kind'); END IF;
  IF NEW.backup_power_scope      IS DISTINCT FROM OLD.backup_power_scope      THEN changed := array_append(changed, 'backup_power_scope'); END IF;
  IF NEW.fibre_down_mbps         IS DISTINCT FROM OLD.fibre_down_mbps         THEN changed := array_append(changed, 'fibre_down_mbps'); END IF;
  IF NEW.router_on_backup        IS DISTINCT FROM OLD.router_on_backup        THEN changed := array_append(changed, 'router_on_backup'); END IF;
  IF NEW.security_armed_response IS DISTINCT FROM OLD.security_armed_response THEN changed := array_append(changed, 'security_armed_response'); END IF;
  IF NEW.security_electric_fence IS DISTINCT FROM OLD.security_electric_fence THEN changed := array_append(changed, 'security_electric_fence'); END IF;
  IF NEW.security_gated          IS DISTINCT FROM OLD.security_gated          THEN changed := array_append(changed, 'security_gated'); END IF;
  IF NEW.security_secure_parking IS DISTINCT FROM OLD.security_secure_parking THEN changed := array_append(changed, 'security_secure_parking'); END IF;

  IF cardinality(changed) > 0 THEN
    UPDATE public.property_evidence
       SET status = 'superseded', reviewed_at = COALESCE(reviewed_at, now())
     WHERE property_id = NEW.id
       AND status IN ('approved', 'pending')
       AND claim = ANY(changed);
  END IF;
  RETURN NULL;  -- AFTER trigger: the return value is ignored
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER properties_supersede_evidence
  AFTER UPDATE ON properties
  FOR EACH ROW EXECUTE FUNCTION supersede_changed_claim_evidence();

-- ALWAYS, not the default ORIGIN: a logical-replication apply, or a session with
-- session_replication_role = 'replica', would otherwise skip the trigger.
ALTER TABLE properties ENABLE ALWAYS TRIGGER properties_supersede_evidence;

-- The newest approval per claim. max() is what makes an older approval unable
-- to revive a badge the newest one let go stale.
--
-- Freshness is NOT applied here: the domain owns RESILIENCE_FRESHNESS_DAYS and
-- passes a cutoff, so the window stays configurable in one place rather than
-- frozen into an interval in this file.
CREATE VIEW property_claim_approval AS
SELECT property_id, claim, max(reviewed_at) AS approved_at
  FROM property_evidence
 WHERE status = 'approved'
 GROUP BY property_id, claim;

COMMIT;
