-- Metrics, approvals and credentials.
--
-- Additive only — no existing table is altered, so this migration is safe to
-- apply to a populated database and safe to leave applied after a `git revert`
-- of the code that reads it.
--
-- All three tables carry business_id NOT NULL with ON DELETE CASCADE, on the
-- same terms as 001: there is no global row, and deleting a business removes
-- its metrics, its queued approvals and its stored credentials with it.

-- ── metrics ────────────────────────────────────────────────────────────────
--
-- One narrow table rather than one per provider. `dimensions` carries the shape
-- that differs between sources (GA4 channel, GSC query, Woo product) so adding
-- a sixth source is an insert, not a migration.
--
-- `currency` is nullable and set only for money metrics. Two businesses can
-- report revenue in different currencies and GA4 may disagree with WooCommerce
-- about which one — storing it per row is what stops a roll-up from adding ZAR
-- to USD and calling the result a number.
CREATE TABLE IF NOT EXISTS metrics (
  id           TEXT PRIMARY KEY,
  business_id  TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  source       TEXT NOT NULL CHECK (source IN ('ga4', 'gsc', 'cloudflare', 'meta', 'woo')),
  metric       TEXT NOT NULL,
  value        NUMERIC(18, 4) NOT NULL,
  currency     TEXT,
  dimensions   JSONB NOT NULL DEFAULT '{}'::jsonb,
  at           TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- The dashboard's only frequent query: this business, this source, this metric,
-- newest first. The composite serves it without a sort.
CREATE INDEX IF NOT EXISTS metrics_business_source_idx
  ON metrics (business_id, source, metric, at DESC);

-- ── approvals ──────────────────────────────────────────────────────────────
--
-- The autonomy model, made durable. Nothing the AI produces reaches a customer
-- without a row here moving to 'approved' first, and the orchestrator publishes
-- from this table rather than directly.
--
-- Status transitions (all guarded in SQL, see repos/approvals.ts):
--   pending   → approved | rejected      owner decides
--   approved  → published                publish succeeded; external_ref set
--   approved  → failed                   publish failed; failure_reason set
--   approved  → pending                  recoverable rejection (media rejected),
--                                        returns to the queue with a reason
--   failed    → approved                 requeued after the cause is fixed
--   rejected, published                  terminal
--
-- Deviation from the plan's three-column sketch, deliberate: `channel`,
-- `urgent` and `failure_reason` are columns rather than payload keys. All three
-- drive the queue read (display, sort order, and the owner-visible reason on a
-- failure), and sorting a queue by a jsonb field is a needless self-inflicted
-- wound. Everything else — title, excerpt, body, rating — stays in payload.
CREATE TABLE IF NOT EXISTS approvals (
  id              TEXT PRIMARY KEY,
  business_id     TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  kind            TEXT NOT NULL CHECK (kind IN ('social_post', 'blog_post', 'review_reply', 'seo_page')),
  channel         TEXT NOT NULL,
  payload         JSONB NOT NULL DEFAULT '{}'::jsonb,
  status          TEXT NOT NULL DEFAULT 'pending'
                    CHECK (status IN ('pending', 'approved', 'rejected', 'published', 'failed')),
  -- An angry customer is a fire; a scheduled post is not. Sorts above age.
  urgent          BOOLEAN NOT NULL DEFAULT false,
  failure_reason  TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_at      TIMESTAMPTZ,
  decided_by      TEXT,
  published_at    TIMESTAMPTZ,
  -- Vendor-native id of the published artifact. This is the rollback handle:
  -- undoing a bad post is a delete against this ref.
  external_ref    TEXT
);
-- The queue read: this business, this status, newest first.
CREATE INDEX IF NOT EXISTS approvals_business_status_idx
  ON approvals (business_id, status, created_at DESC);

-- ── credentials ────────────────────────────────────────────────────────────
--
-- Envelope-encrypted vendor secrets, ~6 providers × 3 businesses. Ciphertext,
-- iv and tag are stored separately because that is what AES-GCM produces and
-- concatenating them into one blob only invites a parsing bug later.
--
-- The table stores ciphertext ONLY. There is no plaintext column and no
-- nullable fallback, so a decrypt failure cannot degrade into "use it raw" —
-- it fails closed and the provider goes dark, which is the correct outcome.
--
-- One live credential per provider per business; rotation overwrites in place
-- and stamps rotated_at.
CREATE TABLE IF NOT EXISTS credentials (
  id           TEXT PRIMARY KEY,
  business_id  TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  provider     TEXT NOT NULL,
  ciphertext   BYTEA NOT NULL,
  iv           BYTEA NOT NULL,
  tag          BYTEA NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  rotated_at   TIMESTAMPTZ,
  UNIQUE (business_id, provider)
);
