-- Tenant model.
--
-- `businesses` is the tenant root; every other row hangs off exactly one via a
-- NOT NULL business_id with ON DELETE CASCADE. Removing a business therefore
-- removes its data completely, which is both the correct behaviour and what
-- POPIA erasure requests need.

CREATE TABLE IF NOT EXISTS businesses (
  id          TEXT PRIMARY KEY,
  slug        TEXT NOT NULL UNIQUE,
  name        TEXT NOT NULL,
  timezone    TEXT NOT NULL DEFAULT 'UTC',
  status      TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS contacts (
  id           TEXT PRIMARY KEY,
  business_id  TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  email        TEXT,
  phone        TEXT,
  stage        TEXT NOT NULL CHECK (stage IN ('lead', 'prospect', 'customer', 'churned')),
  source       TEXT NOT NULL,
  tags         TEXT[] NOT NULL DEFAULT '{}',
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Every read is "this business, newest first" — the composite index serves it
-- directly instead of scanning and sorting.
CREATE INDEX IF NOT EXISTS contacts_business_idx ON contacts (business_id, created_at DESC);

CREATE TABLE IF NOT EXISTS reviews (
  id            TEXT PRIMARY KEY,
  business_id   TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  author        TEXT NOT NULL,
  rating        INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  text          TEXT NOT NULL,
  platform      TEXT NOT NULL CHECK (platform IN ('google', 'meta', 'other')),
  responded_at  TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS reviews_business_idx ON reviews (business_id, created_at DESC);

CREATE TABLE IF NOT EXISTS drafts (
  id           TEXT PRIMARY KEY,
  business_id  TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  title        TEXT NOT NULL,
  body         TEXT NOT NULL,
  channel      TEXT NOT NULL,
  tags         TEXT[] NOT NULL DEFAULT '{}',
  source       TEXT NOT NULL CHECK (source IN ('ai-writer', 'manual')),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS drafts_business_idx ON drafts (business_id, created_at DESC);

CREATE TABLE IF NOT EXISTS campaigns (
  id            TEXT PRIMARY KEY,
  business_id   TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  name          TEXT NOT NULL,
  platform      TEXT NOT NULL CHECK (platform IN ('meta-ads', 'google-ads')),
  objective     TEXT NOT NULL,
  daily_budget  NUMERIC(12, 2) NOT NULL,
  status        TEXT NOT NULL CHECK (status IN ('draft', 'active', 'paused', 'completed')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS campaigns_business_idx ON campaigns (business_id, created_at DESC);

CREATE TABLE IF NOT EXISTS events (
  id           TEXT PRIMARY KEY,
  business_id  TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  type         TEXT NOT NULL,
  data         JSONB NOT NULL DEFAULT '{}'::jsonb,
  at           TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS events_business_idx ON events (business_id, at DESC);
