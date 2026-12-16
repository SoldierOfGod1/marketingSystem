-- Kairo: the Grok orchestrator's runs and every step inside them.
--
-- Additive only, on the same terms as 002: no existing table is altered, so
-- this is safe on a populated database and safe to leave applied after a
-- revert of the code that reads it.
--
-- A run is one goal for one business ("plan next week's posts"). Its steps are
-- the tool calls, tool results and words the model produced, in order, so the
-- dashboard can show exactly what Kairo did and what it cost.

CREATE TABLE IF NOT EXISTS agent_runs (
  id             TEXT PRIMARY KEY,
  business_id    TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  agent          TEXT NOT NULL DEFAULT 'kairo',
  goal           TEXT NOT NULL,
  trigger        TEXT NOT NULL CHECK (trigger IN ('owner', 'schedule')),
  status         TEXT NOT NULL DEFAULT 'running'
                   CHECK (status IN ('running', 'succeeded', 'failed', 'cancelled')),
  model          TEXT NOT NULL,
  summary        TEXT,
  error          TEXT,
  input_tokens   INTEGER NOT NULL DEFAULT 0,
  output_tokens  INTEGER NOT NULL DEFAULT 0,
  cost_usd       NUMERIC(12, 6) NOT NULL DEFAULT 0,
  approval_ids   JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at    TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS agent_runs_business_idx
  ON agent_runs (business_id, created_at DESC);

-- One run at a time per business: a second "plan the week" while the first is
-- still working would draft everything twice. The database, not the API, is
-- what makes that impossible.
CREATE UNIQUE INDEX IF NOT EXISTS agent_runs_one_running_idx
  ON agent_runs (business_id) WHERE status = 'running';

CREATE TABLE IF NOT EXISTS agent_steps (
  run_id   TEXT NOT NULL REFERENCES agent_runs(id) ON DELETE CASCADE,
  seq      INTEGER NOT NULL,
  kind     TEXT NOT NULL CHECK (kind IN ('tool_call', 'tool_result', 'text', 'error')),
  name     TEXT,
  input    JSONB,
  output   JSONB,
  at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (run_id, seq)
);
